import { randomUUID } from 'node:crypto';
import type {
    ActorContext,
    BulkActionResult,
    BulkNoteAction,
    NoteInput,
    NoteMemoryCard,
    NoteRecord,
    NoteTemplateInput,
    NoteTemplateRecord,
    NoteVersionRecord,
    PageRequest,
    PageResult,
} from '../../../shared/contracts.js';
import { normalizePage } from '../../../domain/pagination.ts';
import { buildNoteSearchFields, computeContentHash } from '../../../domain/search-text.ts';
import { findDroppedSecretBlockIds, scanForPlaintextSecrets } from '../../../domain/secret-scanner.ts';
import { safeFtsQuery } from '../../../domain/validation.ts';
import { executeBulkNoteAction } from './bulk.ts';
import { syncNoteMentionLinks } from './note-mentions.ts';
import { WorkspaceProjectsService } from './projects.ts';
import {
    createCustomNoteTemplate,
    deleteCustomNoteTemplate,
    listAllNoteTemplates,
    updateCustomNoteTemplate,
} from './templates.ts';
import { upsertEntityTrashEntry } from './trash-helpers.ts';

import { nowIso, mapNote } from './base.ts';

export class OptimisticConcurrencyError extends Error {
    readonly currentVersion: number;
    constructor(message: string, currentVersion: number) {
        super(message);
        this.name = 'OptimisticConcurrencyError';
        this.currentVersion = currentVersion;
    }
}

export class WorkspaceNotesService extends WorkspaceProjectsService {
    listNotesPage(input: PageRequest = {}): PageResult<NoteRecord> {
        const { limit, offset, query } = normalizePage(input);
        const projectId = input.projectId ?? null;
        const match = safeFtsQuery(query);
        const normalizedQuery = query.trim().toLocaleLowerCase();
        const titleLike = `%${normalizedQuery.replace(/[\\%_]/g, '\\$&')}%`;
        const includeLocked = input.includeLocked === true ? 1 : 0;
        const includeArchived = input.includeArchived === true ? 1 : 0;
        const unlockedFilter =
            normalizedQuery === ''
                ? 'locked = 0'
                : match
                  ? `(locked = 0 AND (id IN (SELECT note_id FROM note_search WHERE note_search MATCH ?) OR lower(title) LIKE ? ESCAPE '\\'))`
                  : `(locked = 0 AND lower(title) LIKE ? ESCAPE '\\')`;
        const queryWhere = `deleted_at IS NULL AND (? = 1 OR archived_at IS NULL) AND (? IS NULL OR project_id = ?) AND (
      (locked = 1 AND ? = 1 AND (? = '' OR lower('locked protected note') LIKE ? ESCAPE '\\')) OR
      ${unlockedFilter}
    )`;
        const baseParams = [includeArchived, projectId, projectId, includeLocked, normalizedQuery, titleLike];
        const params =
            normalizedQuery === ''
                ? baseParams
                : match
                  ? [...baseParams, match, titleLike]
                  : [...baseParams, titleLike];
        const totalRow = this.db
            .prepare(`SELECT count(*) AS total FROM notes WHERE ${queryWhere}`)
            .get(...params) as { total: number };
        const rows = this.db
            .prepare(
                `SELECT id, project_id, folder_id,
      CASE WHEN locked = 1 THEN 'Locked note' ELSE title END AS title,
      CASE WHEN locked = 1 THEN '' ELSE substr(content, 1, 600) END AS content,
      content_version, is_pinned, sort_order,
      CASE WHEN locked = 1 THEN '' ELSE ai_summary END AS ai_summary,
      CASE WHEN locked = 1 THEN '[]' ELSE ai_key_facts_json END AS ai_key_facts_json,
      CASE WHEN locked = 1 THEN '[]' ELSE ai_search_terms_json END AS ai_search_terms_json,
      lifecycle_status, superseded_by_id, meta_source_hash,
      created_at, updated_at, archived_at, locked
      FROM notes WHERE ${queryWhere} ORDER BY is_pinned DESC, updated_at DESC, id DESC LIMIT ? OFFSET ?`,
            )
            .all(...params, limit, offset) as Array<Record<string, unknown>>;
        const items = rows.map(mapNote);
        return {
            items,
            total: Number(totalRow.total),
            limit,
            offset,
            hasMore: offset + items.length < Number(totalRow.total),
        };
    }

    getNoteById(id: string): NoteRecord {
        const note = this.getNote(id);
        if (!note) throw new Error('Note not found.');
        return note;
    }

    private assertFolderMatchesProject(folderId: string, projectId: string | null): void {
        const folder = this.db
            .prepare('SELECT id, project_id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
            .get(folderId) as { id: string; project_id: string | null } | undefined;
        if (!folder) throw new Error('Folder not found.');
        if ((folder.project_id ?? null) !== (projectId ?? null)) {
            throw new Error('The selected folder belongs to a different project.');
        }
    }

    private normalizeMemoryCardInput(card: {
        summary?: string | undefined;
        keyFacts?: string[] | undefined;
        searchTerms?: string[] | undefined;
    }): { summary: string; keyFactsJson: string; searchTermsJson: string } {
        const summary = (card.summary ?? '').trim().slice(0, 320);
        const keyFacts = (card.keyFacts ?? [])
            .map((f) => f.trim().slice(0, 200))
            .filter(Boolean)
            .slice(0, 12);
        const searchTerms = (card.searchTerms ?? [])
            .map((t) => t.trim().slice(0, 64))
            .filter(Boolean)
            .slice(0, 20);
        const combined = [summary, ...keyFacts, ...searchTerms].join(' ');
        const leaks = scanForPlaintextSecrets(combined);
        if (leaks.length > 0) {
            throw new Error(
                `Blocked secret leak in Note Memory Card (${leaks.map((l) => l.label).join(', ')}). Store secrets in Vault Secret Blocks instead.`,
            );
        }
        return {
            summary,
            keyFactsJson: JSON.stringify(keyFacts),
            searchTermsJson: JSON.stringify(searchTerms),
        };
    }

    createNote(input: NoteInput, actor?: ActorContext): NoteRecord {
        const id = randomUUID();
        const now = nowIso();
        if (input.projectId) this.assertProjectExists(input.projectId);
        if (input.folderId) this.assertFolderMatchesProject(input.folderId, input.projectId ?? null);
        const searchFields = buildNoteSearchFields(input.content);
        const hasMemoryCard =
            input.aiSummary !== undefined ||
            input.aiKeyFacts !== undefined ||
            input.aiSearchTerms !== undefined;
        const card = hasMemoryCard
            ? this.normalizeMemoryCardInput({
                  summary: input.aiSummary,
                  keyFacts: input.aiKeyFacts,
                  searchTerms: input.aiSearchTerms,
              })
            : { summary: '', keyFactsJson: '[]', searchTermsJson: '[]' };
        const title = input.title.trim() || 'Untitled note';
        const insert = this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO notes (
                        id, project_id, folder_id, title, content, is_pinned,
                        search_body, search_body_ready, search_identifiers,
                        ai_summary, ai_key_facts_json, ai_search_terms_json,
                        lifecycle_status, superseded_by_id, meta_source_hash,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                )
                .run(
                    id,
                    input.projectId ?? null,
                    input.folderId ?? null,
                    title,
                    input.content,
                    input.isPinned ? 1 : 0,
                    searchFields.searchBody,
                    searchFields.searchIdentifiers,
                    card.summary,
                    card.keyFactsJson,
                    card.searchTermsJson,
                    input.lifecycleStatus ?? 'active',
                    input.supersededById ?? null,
                    hasMemoryCard ? searchFields.contentHash : null,
                    now,
                    now,
                );
            syncNoteMentionLinks(this.db, id, input.content, now);
            this.addActivity('note', id, 'created', `Created note ${title}`, actor);
        });
        insert.immediate();
        const note = this.getNote(id);
        if (!note) throw new Error('Note creation could not be verified.');
        return note;
    }

    updateNote(id: string, input: Partial<NoteInput>, actor?: ActorContext): NoteRecord {
        const existing = this.db
            .prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL AND locked = 0')
            .get(id) as Record<string, unknown> | undefined;
        if (!existing) throw new Error('Note not found or note is locked.');
        const currentVersion = Number(existing['content_version']);
        if (input.expectedVersion !== undefined && input.expectedVersion !== currentVersion) {
            throw new OptimisticConcurrencyError(
                `Conflict: note was modified concurrently (expected v${input.expectedVersion}, current v${currentVersion}). Reload before retrying.`,
                currentVersion,
            );
        }
        const projectId =
            input.projectId === undefined
                ? existing['project_id']
                    ? String(existing['project_id'])
                    : null
                : input.projectId;
        if (projectId) this.assertProjectExists(projectId);
        const folderId =
            input.folderId === undefined
                ? existing['folder_id']
                    ? String(existing['folder_id'])
                    : null
                : input.folderId;
        if (folderId) this.assertFolderMatchesProject(folderId, projectId);
        const title = input.title?.trim() ?? String(existing['title']);
        const existingContent = String(existing['content']);
        const content = input.content ?? existingContent;
        // Guard against programmatic/MCP edits accidentally stripping embedded encrypted Secret Block nodes.
        if (input.content !== undefined && actor?.type === 'mcp') {
            const dropped = findDroppedSecretBlockIds(
                existingContent,
                content,
                input.explicitlyRemovedSecretIds,
            );
            if (dropped.length > 0) {
                throw new Error(
                    `Edit rejected: would drop embedded encrypted secret block reference(s) (${dropped.join(', ')}). Preserve data-secret-id nodes or pass explicitlyRemovedSecretIds.`,
                );
            }
        }
        const searchFields = buildNoteSearchFields(content);
        const hasMemoryCardUpdate =
            input.aiSummary !== undefined ||
            input.aiKeyFacts !== undefined ||
            input.aiSearchTerms !== undefined;
        const card = hasMemoryCardUpdate
            ? this.normalizeMemoryCardInput({
                  summary: input.aiSummary ?? String(existing['ai_summary'] ?? ''),
                  keyFacts: input.aiKeyFacts,
                  searchTerms: input.aiSearchTerms,
              })
            : null;
        const nextSummary = card ? card.summary : String(existing['ai_summary'] ?? '');
        const nextFactsJson =
            card && input.aiKeyFacts !== undefined
                ? card.keyFactsJson
                : String(existing['ai_key_facts_json'] ?? '[]');
        const nextTermsJson =
            card && input.aiSearchTerms !== undefined
                ? card.searchTermsJson
                : String(existing['ai_search_terms_json'] ?? '[]');
        const nextMetaHash = hasMemoryCardUpdate
            ? searchFields.contentHash
            : existing['meta_source_hash']
              ? String(existing['meta_source_hash'])
              : null;
        const nextPinned =
            input.isPinned === undefined ? Number(existing['is_pinned'] ?? 0) : input.isPinned ? 1 : 0;
        const nextLifecycle = input.lifecycleStatus ?? String(existing['lifecycle_status'] ?? 'active');
        const nextSupersededBy =
            input.supersededById === undefined
                ? existing['superseded_by_id']
                    ? String(existing['superseded_by_id'])
                    : null
                : input.supersededById;
        const now = nowIso();
        const update = this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO note_versions (id, note_id, content_version, title, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
                )
                .run(randomUUID(), id, currentVersion, existing['title'], existing['content'], now);
            const result = this.db
                .prepare(
                    `UPDATE notes SET
                        title = ?, content = ?, project_id = ?, folder_id = ?, is_pinned = ?,
                        search_body = ?, search_body_ready = 1, search_identifiers = ?,
                        ai_summary = ?, ai_key_facts_json = ?, ai_search_terms_json = ?,
                        lifecycle_status = ?, superseded_by_id = ?, meta_source_hash = ?,
                        content_version = content_version + 1, updated_at = ?
                     WHERE id = ? AND content_version = ?`,
                )
                .run(
                    title,
                    content,
                    projectId,
                    folderId,
                    nextPinned,
                    searchFields.searchBody,
                    searchFields.searchIdentifiers,
                    nextSummary,
                    nextFactsJson,
                    nextTermsJson,
                    nextLifecycle,
                    nextSupersededBy,
                    nextMetaHash,
                    now,
                    id,
                    currentVersion,
                );
            if (result.changes !== 1) {
                throw new OptimisticConcurrencyError(
                    'This note changed during the save. Refresh it before editing again.',
                    currentVersion + 1,
                );
            }
            syncNoteMentionLinks(this.db, id, content, now);
            this.addActivity('note', id, 'updated', `Updated note ${title}`, actor);
        });
        update.immediate();
        const note = this.getNote(id);
        if (!note) throw new Error('Note update could not be verified.');
        return note;
    }

    moveNote(
        id: string,
        target: { projectId?: string | null | undefined; folderId?: string | null | undefined },
        actor?: ActorContext,
    ): NoteRecord {
        const existing = this.db
            .prepare('SELECT id, title, project_id, folder_id FROM notes WHERE id = ? AND deleted_at IS NULL')
            .get(id) as
            { id: string; title: string; project_id: string | null; folder_id: string | null } | undefined;
        if (!existing) throw new Error('Note not found.');
        let nextProjectId = target.projectId === undefined ? existing.project_id : target.projectId;
        const nextFolderId = target.folderId === undefined ? existing.folder_id : target.folderId;
        if (nextFolderId) {
            const folder = this.db
                .prepare('SELECT project_id FROM note_folders WHERE id = ? AND deleted_at IS NULL')
                .get(nextFolderId) as { project_id: string | null } | undefined;
            if (!folder) throw new Error('Target folder not found.');
            nextProjectId = folder.project_id;
        } else if (nextProjectId) {
            this.assertProjectExists(nextProjectId);
        }
        const now = nowIso();
        const tx = this.db.transaction(() => {
            this.db
                .prepare('UPDATE notes SET project_id = ?, folder_id = ?, updated_at = ? WHERE id = ?')
                .run(nextProjectId ?? null, nextFolderId ?? null, now, id);
            this.addActivity('note', id, 'moved', `Moved note ${existing.title}`, actor);
        });
        tx.immediate();
        return this.getNoteById(id);
    }

    pinNote(id: string, pinned: boolean, actor?: ActorContext): NoteRecord {
        const result = this.db
            .prepare('UPDATE notes SET is_pinned = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
            .run(pinned ? 1 : 0, nowIso(), id);
        if (result.changes === 0) throw new Error('Note not found.');
        this.addActivity('note', id, 'updated', pinned ? 'Pinned note' : 'Unpinned note', actor);
        return this.getNoteById(id);
    }

    setNoteMemoryCard(id: string, card: NoteMemoryCard, actor?: ActorContext): NoteRecord {
        const existing = this.db
            .prepare(
                'SELECT id, content, title FROM notes WHERE id = ? AND deleted_at IS NULL AND locked = 0',
            )
            .get(id) as { id: string; content: string; title: string } | undefined;
        if (!existing) throw new Error('Note not found or note is locked.');
        const normalized = this.normalizeMemoryCardInput(card);
        const hash = computeContentHash(existing.content);
        const tx = this.db.transaction(() => {
            this.db
                .prepare(
                    `UPDATE notes SET ai_summary = ?, ai_key_facts_json = ?, ai_search_terms_json = ?,
                     lifecycle_status = ?, superseded_by_id = ?, meta_source_hash = ?
                     WHERE id = ?`,
                )
                .run(
                    normalized.summary,
                    normalized.keyFactsJson,
                    normalized.searchTermsJson,
                    card.lifecycleStatus,
                    card.supersededById ?? null,
                    hash,
                    id,
                );
            this.addActivity(
                'note',
                id,
                'memory_card_updated',
                `Indexed memory card for ${existing.title}`,
                actor,
            );
        });
        tx.immediate();
        return this.getNoteById(id);
    }

    listNoteVersions(noteId: string, limit = 20): NoteVersionRecord[] {
        const bounded = Math.min(Math.max(limit, 1), 100);
        const rows = this.db
            .prepare(
                `SELECT id, note_id, content_version, title, content, created_at
                 FROM note_versions WHERE note_id = ? ORDER BY content_version DESC LIMIT ?`,
            )
            .all(noteId, bounded) as Array<Record<string, unknown>>;
        return rows.map((row) => ({
            id: String(row['id']),
            noteId: String(row['note_id']),
            contentVersion: Number(row['content_version']),
            title: String(row['title']),
            content: String(row['content']),
            createdAt: String(row['created_at']),
        }));
    }

    restoreNoteVersion(noteId: string, versionNumber: number, actor?: ActorContext): NoteRecord {
        const snapshot = this.db
            .prepare('SELECT title, content FROM note_versions WHERE note_id = ? AND content_version = ?')
            .get(noteId, versionNumber) as { title: string; content: string } | undefined;
        if (!snapshot) throw new Error(`Note version v${versionNumber} not found.`);
        return this.updateNote(noteId, { title: snapshot.title, content: snapshot.content }, actor);
    }

    removeNote(id: string, actor?: ActorContext): void {
        const now = nowIso();
        const tx = this.db.transaction(() => {
            const row = this.db
                .prepare(
                    'SELECT id, project_id, title FROM notes WHERE id = ? AND deleted_at IS NULL AND locked = 0',
                )
                .get(id) as { id: string; project_id: string | null; title: string } | undefined;
            if (!row) throw new Error('Note not found or note is locked.');
            const result = this.db
                .prepare(
                    'UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL AND locked = 0',
                )
                .run(now, now, id);
            if (result.changes === 0) throw new Error('Note not found or note is locked.');
            upsertEntityTrashEntry(this.db, {
                entityType: 'note',
                entityId: id,
                title: row.title || 'Untitled note',
                projectId: row.project_id,
                deletedAt: now,
            });
            this.addActivity('note', id, 'deleted', 'Moved note to trash', actor);
        });
        tx.immediate();
    }

    bulkNotes(ids: string[], action: BulkNoteAction): BulkActionResult {
        return executeBulkNoteAction(this.db, ids, action, (entityType, entityId, eventType, summary) =>
            this.addActivity(entityType, entityId, eventType, summary),
        );
    }

    listNoteTemplates(): NoteTemplateRecord[] {
        return listAllNoteTemplates(this.db);
    }

    createNoteTemplate(input: NoteTemplateInput): NoteTemplateRecord {
        return createCustomNoteTemplate(this.db, input);
    }

    updateNoteTemplate(id: string, input: Partial<NoteTemplateInput>): NoteTemplateRecord {
        return updateCustomNoteTemplate(this.db, id, input);
    }

    deleteNoteTemplate(id: string): void {
        deleteCustomNoteTemplate(this.db, id);
    }
}
