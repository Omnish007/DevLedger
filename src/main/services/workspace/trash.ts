import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { EntityType, PageResult, TrashItemRecord } from '../../../shared/contracts.js';
import { escapeLikeQuery, normalizePage } from '../../../domain/pagination.ts';
import type { DocumentStorageService } from '../storage.ts';
import { closeActiveTimerForTask } from './trash-helpers.ts';

export interface ListTrashInput {
    entityType?: EntityType | undefined;
    query?: string | undefined;
    limit?: number | undefined;
    offset?: number | undefined;
}

const VALID_ENTITY_TYPES = new Set<EntityType>(['project', 'note', 'task', 'document', 'contact']);

function parseSnapshot(raw: unknown): Record<string, unknown> {
    if (typeof raw !== 'string' || !raw.trim()) return {};
    try {
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
    } catch {
        return {};
    }
}

function addTrashActivity(
    db: Database.Database,
    entityType: EntityType,
    entityId: string,
    eventType: string,
    summary: string,
    now: string,
): void {
    db.prepare(
        `INSERT INTO activity_events (id, entity_type, entity_id, event_type, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(randomUUID(), entityType, entityId, eventType, summary, now);
}

/**
 * Lists trashed records across all supported workspace entities with parent-status context.
 */
export function listTrashPage(
    db: Database.Database,
    input: ListTrashInput = {},
): PageResult<TrashItemRecord> {
    const page = normalizePage(input);
    const filterType = input.entityType && VALID_ENTITY_TYPES.has(input.entityType) ? input.entityType : null;
    const rows = db
        .prepare(
            `SELECT id, entity_type, entity_id, deleted_at, restore_until, snapshot_json
             FROM entity_trash
             WHERE (? IS NULL OR entity_type = ?)
             ORDER BY deleted_at DESC, id DESC`,
        )
        .all(filterType, filterType) as Array<{
        id: string;
        entity_type: string;
        entity_id: string;
        deleted_at: string;
        restore_until: string | null;
        snapshot_json: string;
    }>;

    const projectRows = db.prepare('SELECT id, name, deleted_at FROM projects').all() as Array<{
        id: string;
        name: string;
        deleted_at: string | null;
    }>;
    const projectsById = new Map(projectRows.map((p) => [p.id, p]));

    const idsByType: Record<'note' | 'task' | 'document' | 'contact', string[]> = {
        note: [],
        task: [],
        document: [],
        contact: [],
    };
    for (const row of rows) {
        if (
            row.entity_type === 'note' ||
            row.entity_type === 'task' ||
            row.entity_type === 'document' ||
            row.entity_type === 'contact'
        ) {
            idsByType[row.entity_type].push(row.entity_id);
        }
    }
    const fetchByIds = <T extends { id: string }>(sqlPrefix: string, ids: string[]): Map<string, T> => {
        const map = new Map<string, T>();
        const CHUNK = 500;
        for (let i = 0; i < ids.length; i += CHUNK) {
            const slice = ids.slice(i, i + CHUNK);
            const placeholders = slice.map(() => '?').join(',');
            const recs = db.prepare(`${sqlPrefix} WHERE id IN (${placeholders})`).all(...slice) as T[];
            for (const rec of recs) map.set(rec.id, rec);
        }
        return map;
    };
    const notesById = fetchByIds<{
        id: string;
        project_id: string | null;
        title: string;
        locked: number;
        deleted_at: string | null;
    }>('SELECT id, project_id, title, locked, deleted_at FROM notes', idsByType.note);
    const tasksById = fetchByIds<{
        id: string;
        project_id: string | null;
        title: string;
        status: string;
        priority: string;
        deleted_at: string | null;
    }>('SELECT id, project_id, title, status, priority, deleted_at FROM tasks', idsByType.task);
    const docsById = fetchByIds<{
        id: string;
        project_id: string | null;
        title: string;
        original_name: string;
        is_encrypted: number;
        deleted_at: string | null;
    }>(
        'SELECT id, project_id, title, original_name, is_encrypted, deleted_at FROM documents',
        idsByType.document,
    );
    const contactsById = fetchByIds<{
        id: string;
        name: string;
        company: string;
        role: string;
        deleted_at: string | null;
    }>('SELECT id, name, company, role, deleted_at FROM contacts', idsByType.contact);

    const queryLower = page.query.trim().toLocaleLowerCase();
    const enriched: TrashItemRecord[] = [];

    for (const row of rows) {
        const entityType = row.entity_type as EntityType;
        if (!VALID_ENTITY_TYPES.has(entityType)) continue;
        const snapshot = parseSnapshot(row.snapshot_json);

        let exists = false;
        let title = typeof snapshot['title'] === 'string' ? snapshot['title'] : '';
        let subtitle = '';
        let projectId: string | null =
            typeof snapshot['projectId'] === 'string' ? snapshot['projectId'] : null;
        let locked = Boolean(snapshot['locked']);
        let parentDeleted = false;

        switch (entityType) {
            case 'project': {
                const rec = projectsById.get(row.entity_id);
                if (!rec || !rec.deleted_at) continue;
                exists = true;
                title = rec.name;
                subtitle = 'Project';
                projectId = rec.id;
                break;
            }
            case 'note': {
                const rec = notesById.get(row.entity_id);
                if (!rec || !rec.deleted_at) continue;
                exists = true;
                locked = Boolean(rec.locked);
                title = locked ? 'Locked note' : rec.title || 'Untitled note';
                projectId = rec.project_id;
                if (projectId) {
                    const proj = projectsById.get(projectId);
                    parentDeleted = !proj || Boolean(proj.deleted_at);
                }
                subtitle = locked ? 'Protected note' : 'Note';
                break;
            }
            case 'task': {
                const rec = tasksById.get(row.entity_id);
                if (!rec || !rec.deleted_at) continue;
                exists = true;
                title = rec.title;
                projectId = rec.project_id;
                if (projectId) {
                    const proj = projectsById.get(projectId);
                    parentDeleted = !proj || Boolean(proj.deleted_at);
                }
                subtitle = `Task · ${rec.status.replaceAll('_', ' ')} · ${rec.priority}`;
                break;
            }
            case 'document': {
                const rec = docsById.get(row.entity_id);
                if (!rec || !rec.deleted_at) continue;
                exists = true;
                title = rec.title;
                projectId = rec.project_id;
                if (projectId) {
                    const proj = projectsById.get(projectId);
                    parentDeleted = !proj || Boolean(proj.deleted_at);
                }
                subtitle = rec.is_encrypted ? `Protected file · ${rec.original_name}` : rec.original_name;
                break;
            }
            case 'contact': {
                const rec = contactsById.get(row.entity_id);
                if (!rec || !rec.deleted_at) continue;
                exists = true;
                title = rec.name;
                subtitle =
                    [rec.role?.replaceAll('_', ' '), rec.company].filter(Boolean).join(' · ') || 'Contact';
                break;
            }
        }

        if (!exists) continue;
        const proj = projectId ? projectsById.get(projectId) : undefined;
        const projectName = proj ? proj.name : null;

        if (queryLower) {
            const hay = `${title} ${subtitle} ${projectName ?? ''}`.toLocaleLowerCase();
            if (!hay.includes(queryLower)) continue;
        }

        enriched.push({
            id: row.id,
            entityType,
            entityId: row.entity_id,
            title,
            subtitle,
            projectId,
            projectName,
            deletedAt: row.deleted_at,
            restoreUntil: row.restore_until,
            parentDeleted,
            locked,
            metadata: snapshot,
        });
    }

    const total = enriched.length;
    const items = enriched.slice(page.offset, page.offset + page.limit);
    return {
        items,
        total,
        limit: page.limit,
        offset: page.offset,
        hasMore: page.offset + items.length < total,
    };
}

function assertActiveProject(db: Database.Database, projectId: string): void {
    const row = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
    if (!row) throw new Error('Target project does not exist or is in Trash.');
}

/**
 * Restores a soft-deleted record from Trash, resolving deleted parent projects cleanly.
 */
export function restoreFromTrash(
    db: Database.Database,
    entityType: EntityType,
    entityId: string,
    targetProjectId?: string | null,
): void {
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
        const trashRow = db
            .prepare('SELECT snapshot_json FROM entity_trash WHERE entity_type = ? AND entity_id = ?')
            .get(entityType, entityId) as { snapshot_json: string } | undefined;
        const snapshot = parseSnapshot(trashRow?.snapshot_json);

        switch (entityType) {
            case 'project': {
                const row = db
                    .prepare('SELECT id, name FROM projects WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string; name: string } | undefined;
                if (!row) throw new Error('Trashed project not found.');
                db.prepare('UPDATE projects SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
                    now,
                    entityId,
                );
                const restoreList = (key: string): string[] =>
                    Array.isArray(snapshot[key])
                        ? (snapshot[key] as unknown[]).filter((v): v is string => typeof v === 'string')
                        : [];
                const cascadeFolderIds = restoreList('cascadeFolderIds');
                if (cascadeFolderIds.length > 0) {
                    const ph = cascadeFolderIds.map(() => '?').join(',');
                    db.prepare(
                        `UPDATE note_folders SET deleted_at = NULL, updated_at = ?
                         WHERE project_id = ? AND deleted_at IS NOT NULL AND id IN (${ph})`,
                    ).run(now, entityId, ...cascadeFolderIds);
                }
                const cascadeIds = restoreList('cascadeTaskIds');
                if (cascadeIds.length > 0) {
                    const ph = cascadeIds.map(() => '?').join(',');
                    db.prepare(
                        `UPDATE tasks SET deleted_at = NULL, updated_at = ?
                         WHERE project_id = ? AND deleted_at IS NOT NULL AND id IN (${ph})`,
                    ).run(now, entityId, ...cascadeIds);
                    db.prepare(
                        `DELETE FROM entity_trash WHERE entity_type = 'task' AND entity_id IN (${ph})`,
                    ).run(...cascadeIds);
                }
                const cascadeNoteIds = restoreList('cascadeNoteIds');
                if (cascadeNoteIds.length > 0) {
                    const ph = cascadeNoteIds.map(() => '?').join(',');
                    db.prepare(
                        `UPDATE notes SET deleted_at = NULL, updated_at = ?
                         WHERE project_id = ? AND deleted_at IS NOT NULL AND id IN (${ph})`,
                    ).run(now, entityId, ...cascadeNoteIds);
                    db.prepare(
                        `DELETE FROM entity_trash WHERE entity_type = 'note' AND entity_id IN (${ph})`,
                    ).run(...cascadeNoteIds);
                }
                const cascadeDocumentIds = restoreList('cascadeDocumentIds');
                if (cascadeDocumentIds.length > 0) {
                    const ph = cascadeDocumentIds.map(() => '?').join(',');
                    db.prepare(
                        `UPDATE documents SET deleted_at = NULL, updated_at = ?
                         WHERE project_id = ? AND deleted_at IS NOT NULL AND id IN (${ph})`,
                    ).run(now, entityId, ...cascadeDocumentIds);
                    db.prepare(
                        `DELETE FROM entity_trash WHERE entity_type = 'document' AND entity_id IN (${ph})`,
                    ).run(...cascadeDocumentIds);
                }
                addTrashActivity(db, 'project', entityId, 'restored', `Restored project ${row.name}`, now);
                break;
            }
            case 'task': {
                const row = db
                    .prepare(
                        'SELECT id, project_id, parent_id, title FROM tasks WHERE id = ? AND deleted_at IS NOT NULL',
                    )
                    .get(entityId) as
                    | { id: string; project_id: string | null; parent_id: string | null; title: string }
                    | undefined;
                if (!row) throw new Error('Trashed task not found.');
                let resolvedProjectId: string | null;
                if (targetProjectId !== undefined) {
                    if (targetProjectId) assertActiveProject(db, targetProjectId);
                    resolvedProjectId = targetProjectId;
                } else {
                    resolvedProjectId = row.project_id;
                    if (resolvedProjectId) {
                        const origProj = db
                            .prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL')
                            .get(resolvedProjectId);
                        if (!origProj) {
                            throw new Error(
                                'The task’s project is in Trash or deleted. Choose an active project, restore without a project, or restore its project first.',
                            );
                        }
                    }
                }
                let nextParentId = row.parent_id;
                if (nextParentId) {
                    const parentRow = db
                        .prepare('SELECT project_id, deleted_at FROM tasks WHERE id = ?')
                        .get(nextParentId) as
                        { project_id: string | null; deleted_at: string | null } | undefined;
                    if (
                        !parentRow ||
                        parentRow.deleted_at !== null ||
                        (parentRow.project_id ?? null) !== (resolvedProjectId ?? null)
                    ) {
                        nextParentId = null;
                    }
                }
                db.prepare(
                    'UPDATE tasks SET project_id = ?, parent_id = ?, deleted_at = NULL, updated_at = ? WHERE id = ?',
                ).run(resolvedProjectId, nextParentId, now, entityId);
                addTrashActivity(db, 'task', entityId, 'restored', `Restored task ${row.title}`, now);
                break;
            }
            case 'note': {
                const row = db
                    .prepare(
                        'SELECT id, project_id, title, locked FROM notes WHERE id = ? AND deleted_at IS NOT NULL',
                    )
                    .get(entityId) as
                    { id: string; project_id: string | null; title: string; locked: number } | undefined;
                if (!row) throw new Error('Trashed note not found.');
                let nextProjectId = row.project_id;
                if (targetProjectId !== undefined) {
                    if (targetProjectId) assertActiveProject(db, targetProjectId);
                    nextProjectId = targetProjectId;
                } else if (nextProjectId) {
                    const proj = db
                        .prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL')
                        .get(nextProjectId);
                    if (!proj) nextProjectId = null;
                }
                db.prepare(
                    'UPDATE notes SET project_id = ?, deleted_at = NULL, updated_at = ? WHERE id = ?',
                ).run(nextProjectId, now, entityId);
                addTrashActivity(
                    db,
                    'note',
                    entityId,
                    'restored',
                    `Restored note ${row.locked ? 'Locked note' : row.title || 'Untitled note'}`,
                    now,
                );
                break;
            }
            case 'document': {
                const row = db
                    .prepare(
                        'SELECT id, project_id, title FROM documents WHERE id = ? AND deleted_at IS NOT NULL',
                    )
                    .get(entityId) as { id: string; project_id: string | null; title: string } | undefined;
                if (!row) throw new Error('Trashed document not found.');
                let nextProjectId = row.project_id;
                if (targetProjectId !== undefined) {
                    if (targetProjectId) assertActiveProject(db, targetProjectId);
                    nextProjectId = targetProjectId;
                } else if (nextProjectId) {
                    const proj = db
                        .prepare('SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL')
                        .get(nextProjectId);
                    if (!proj) nextProjectId = null;
                }
                db.prepare(
                    'UPDATE documents SET project_id = ?, deleted_at = NULL, updated_at = ? WHERE id = ?',
                ).run(nextProjectId, now, entityId);
                addTrashActivity(db, 'document', entityId, 'restored', `Restored document ${row.title}`, now);
                break;
            }
            case 'contact': {
                const row = db
                    .prepare('SELECT id, name FROM contacts WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string; name: string } | undefined;
                if (!row) throw new Error('Trashed contact not found.');
                db.prepare('UPDATE contacts SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
                    now,
                    entityId,
                );
                addTrashActivity(db, 'contact', entityId, 'restored', `Restored contact ${row.name}`, now);
                break;
            }
        }

        db.prepare('DELETE FROM entity_trash WHERE entity_type = ? AND entity_id = ?').run(
            entityType,
            entityId,
        );
    });
    tx.immediate();
}

function deletePolymorphicArtifacts(db: Database.Database, entityType: EntityType, entityId: string): void {
    db.prepare('DELETE FROM entity_tags WHERE entity_type = ? AND entity_id = ?').run(entityType, entityId);
    db.prepare(
        'DELETE FROM entity_links WHERE (source_type = ? AND source_id = ?) OR (target_type = ? AND target_id = ?)',
    ).run(entityType, entityId, entityType, entityId);
    db.prepare('DELETE FROM reminders WHERE entity_type = ? AND entity_id = ?').run(entityType, entityId);
    db.prepare('DELETE FROM activity_events WHERE entity_type = ? AND entity_id = ?').run(
        entityType,
        entityId,
    );
    db.prepare('DELETE FROM background_jobs WHERE target_type = ? AND target_id = ?').run(
        entityType,
        entityId,
    );
    db.prepare('DELETE FROM semantic_chunks WHERE source_type = ? AND source_id = ?').run(
        entityType,
        entityId,
    );
    db.prepare("DELETE FROM ai_summary_cache WHERE citations_json LIKE ? ESCAPE '\\'").run(
        `%${escapeLikeQuery(entityId)}%`,
    );
    db.prepare('DELETE FROM entity_trash WHERE entity_type = ? AND entity_id = ?').run(entityType, entityId);
}

/**
 * Permanently deletes a single record from Trash, respecting FK constraints (`tasks.parent_id` RESTRICT)
 * and delegating documents to `DocumentStorageService.removeDocument` for unreferenced blob cleanup.
 */
export async function purgeFromTrash(
    db: Database.Database,
    storage: DocumentStorageService,
    entityType: EntityType,
    entityId: string,
): Promise<void> {
    if (entityType === 'document') {
        await storage.removeDocument(entityId);
        return;
    }

    if (entityType === 'project') {
        const deletedDocRows = db
            .prepare('SELECT id FROM documents WHERE project_id = ? AND deleted_at IS NOT NULL')
            .all(entityId) as Array<{ id: string }>;
        for (const doc of deletedDocRows) {
            await storage.removeDocument(doc.id);
        }
    }

    const now = new Date().toISOString();
    const tx = db.transaction(() => {
        switch (entityType) {
            case 'note': {
                const row = db
                    .prepare('SELECT id, locked FROM notes WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string; locked: number } | undefined;
                if (!row) throw new Error('Trashed note not found.');
                if (row.locked)
                    throw new Error('Remove Vault protection before permanently deleting this note.');
                db.prepare('DELETE FROM note_secret_blocks WHERE note_id = ?').run(entityId);
                deletePolymorphicArtifacts(db, 'note', entityId);
                db.prepare('DELETE FROM notes WHERE id = ?').run(entityId);
                break;
            }
            case 'task': {
                const row = db
                    .prepare('SELECT id FROM tasks WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string } | undefined;
                if (!row) throw new Error('Trashed task not found.');
                closeActiveTimerForTask(db, entityId, now);
                // Detach children cleanly to satisfy tasks.parent_id ON DELETE RESTRICT
                db.prepare('UPDATE tasks SET parent_id = NULL WHERE parent_id = ?').run(entityId);
                deletePolymorphicArtifacts(db, 'task', entityId);
                db.prepare('DELETE FROM tasks WHERE id = ?').run(entityId);
                break;
            }
            case 'contact': {
                const row = db
                    .prepare('SELECT id FROM contacts WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string } | undefined;
                if (!row) throw new Error('Trashed contact not found.');
                deletePolymorphicArtifacts(db, 'contact', entityId);
                db.prepare('DELETE FROM contacts WHERE id = ?').run(entityId);
                break;
            }
            case 'project': {
                const row = db
                    .prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NOT NULL')
                    .get(entityId) as { id: string } | undefined;
                if (!row) throw new Error('Trashed project not found.');
                // Safely detach any still-active tasks before removing the project row.
                db.prepare(
                    'UPDATE tasks SET project_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                ).run(now, entityId);
                const projectTasks = db
                    .prepare('SELECT id FROM tasks WHERE project_id = ? AND deleted_at IS NOT NULL')
                    .all(entityId) as Array<{ id: string }>;
                for (const t of projectTasks) {
                    closeActiveTimerForTask(db, t.id, now);
                    deletePolymorphicArtifacts(db, 'task', t.id);
                }
                // Clear parent_id self-references first so ON DELETE RESTRICT does not block deletion
                db.prepare(
                    'UPDATE tasks SET parent_id = NULL WHERE project_id = ? AND deleted_at IS NOT NULL',
                ).run(entityId);
                db.prepare('DELETE FROM tasks WHERE project_id = ? AND deleted_at IS NOT NULL').run(entityId);

                const deletedNotes = db
                    .prepare(
                        'SELECT id FROM notes WHERE project_id = ? AND deleted_at IS NOT NULL AND locked = 0',
                    )
                    .all(entityId) as Array<{ id: string }>;
                for (const n of deletedNotes) {
                    db.prepare('DELETE FROM note_secret_blocks WHERE note_id = ?').run(n.id);
                    deletePolymorphicArtifacts(db, 'note', n.id);
                    db.prepare('DELETE FROM notes WHERE id = ?').run(n.id);
                }

                deletePolymorphicArtifacts(db, 'project', entityId);
                db.prepare('DELETE FROM projects WHERE id = ?').run(entityId);
                break;
            }
        }
    });
    tx.immediate();
}

/**
 * Permanently purges all recoverable items in Trash cleanly in dependency order.
 */
export async function emptyWorkspaceTrash(
    db: Database.Database,
    storage: DocumentStorageService,
): Promise<{ purgedCount: number }> {
    const items = listTrashPage(db, { limit: 10_000, offset: 0 }).items;
    const orderRank: Record<EntityType, number> = {
        document: 0,
        task: 1,
        note: 2,
        contact: 3,
        project: 4,
    };
    const sorted = [...items].sort((a, b) => (orderRank[a.entityType] ?? 9) - (orderRank[b.entityType] ?? 9));
    let purgedCount = 0;
    for (const item of sorted) {
        if (item.entityType === 'note' && item.locked) continue;
        await purgeFromTrash(db, storage, item.entityType, item.entityId);
        purgedCount += 1;
    }
    // Remove orphaned trash pointers whose underlying records no longer exist
    db.prepare(
        `DELETE FROM entity_trash WHERE NOT (
            (entity_type = 'project' AND EXISTS (SELECT 1 FROM projects p WHERE p.id = entity_id AND p.deleted_at IS NOT NULL)) OR
            (entity_type = 'note' AND EXISTS (SELECT 1 FROM notes n WHERE n.id = entity_id AND n.deleted_at IS NOT NULL)) OR
            (entity_type = 'task' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = entity_id AND t.deleted_at IS NOT NULL)) OR
            (entity_type = 'document' AND EXISTS (SELECT 1 FROM documents d WHERE d.id = entity_id AND d.deleted_at IS NOT NULL)) OR
            (entity_type = 'contact' AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = entity_id AND c.deleted_at IS NOT NULL))
        )`,
    ).run();
    return { purgedCount };
}
