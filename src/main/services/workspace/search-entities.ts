import type Database from 'better-sqlite3';
import type { NoteLifecycleStatus, SearchResult } from '../../../shared/contracts.js';
import { stripHtmlToPlainText } from '../../../domain/html-text.ts';
import type { ParsedSearchQuery } from '../../../domain/search-query.ts';
import { computeContentHash, type RankedIdItem } from '../../../domain/search-text.ts';
import type { LexicalQueryPlan } from '../../../domain/validation.ts';
import { parseStringArray } from './base.ts';
import { getFolderBreadcrumbPath } from './note-folders.ts';

type SearchRow = Array<Record<string, unknown>>;

export interface SearchEntityContext {
    db: Database.Database;
    filters: ParsedSearchQuery;
    plan: LexicalQueryPlan;
    projectParam: string | null;
    folderIdFilter: string | null;
    tagName: string | null;
    after: string | null;
    before: string | null;
    includeArchived: boolean;
    hasText: boolean;
    escapedRaw: string;
    limit: number;
    cloudMcpOnly?: boolean | undefined;
    allowedProjectIds?: string[] | null | undefined;
    runSafeFts: <T>(queryFn: () => T[]) => T[];
}

function projectScopeClause(col: string, context: SearchEntityContext, params: unknown[]): string {
    const clauses: string[] = [];
    if (context.projectParam) {
        clauses.push(`${col} = ?`);
        params.push(context.projectParam);
    }
    if (context.allowedProjectIds) {
        if (!context.allowedProjectIds.length) return '0 = 1';
        clauses.push(`${col} IN (${context.allowedProjectIds.map(() => '?').join(',')})`);
        params.push(...context.allowedProjectIds);
    }
    if (context.cloudMcpOnly) {
        clauses.push(
            `(${col} IS NULL OR EXISTS (SELECT 1 FROM projects pr WHERE pr.id = ${col} AND pr.cloud_mcp_allowed = 1 AND pr.deleted_at IS NULL))`,
        );
    }
    return clauses.length ? clauses.join(' AND ') : '1 = 1';
}

function buildTrigramQuery(rawText: string): string | null {
    const cleaned = rawText.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 3) return null;
    return `"${cleaned.replaceAll('"', '""')}"`;
}

function buildNoteLinkedHints(db: Database.Database, noteId: string): string[] {
    const rows = db
        .prepare(
            `SELECT
                CASE WHEN el.source_type = 'note' AND el.source_id = ? THEN el.target_type ELSE el.source_type END AS rel_type,
                CASE WHEN el.source_type = 'note' AND el.source_id = ? THEN el.target_id ELSE el.source_id END AS rel_id,
                el.relationship
             FROM entity_links el
             WHERE (el.source_type = 'note' AND el.source_id = ?) OR (el.target_type = 'note' AND el.target_id = ?)
             LIMIT 3`,
        )
        .all(noteId, noteId, noteId, noteId) as Array<{
        rel_type: string;
        rel_id: string;
        relationship: string;
    }>;
    const hints: string[] = [];
    for (const r of rows) {
        const table =
            r.rel_type === 'note'
                ? 'notes'
                : r.rel_type === 'task'
                  ? 'tasks'
                  : r.rel_type === 'contact'
                    ? 'contacts'
                    : r.rel_type === 'document'
                      ? 'documents'
                      : 'projects';
        const col = r.rel_type === 'contact' || r.rel_type === 'project' ? 'name' : 'title';
        const target = db
            .prepare(`SELECT ${col} AS label FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
            .get(r.rel_id) as { label: string } | undefined;
        if (target?.label) hints.push(`${r.relationship} ${r.rel_type}: ${target.label.slice(0, 60)}`);
    }
    return hints;
}

function mapNoteRowLightweight(row: Record<string, unknown>, highlighted: boolean): SearchResult {
    const id = String(row['id']);
    const rawExcerpt = String(row['excerpt'] ?? '');
    const excerpt = stripHtmlToPlainText(rawExcerpt, { preserveMark: highlighted }).slice(0, 220);
    const summary = String(row['ai_summary'] ?? '');
    return {
        id,
        type: 'note',
        title: String(row['title']),
        excerpt: excerpt || summary,
        projectId: row['project_id'] ? String(row['project_id']) : null,
        updatedAt: String(row['updated_at']),
        archived: Boolean(row['archived_at']),
        summary: summary || undefined,
        keyFacts: parseStringArray(row['ai_key_facts_json'], 6),
        lifecycleStatus: (row['lifecycle_status'] as NoteLifecycleStatus | undefined) ?? 'active',
        supersededById: row['superseded_by_id'] ? String(row['superseded_by_id']) : null,
    };
}

/**
 * Hydrates expensive note search metadata (`folderPath`, `metaStale`, `linkedHints`, and fallback
 * excerpt) only for the final paginated result slice rather than every RRF candidate.
 */
export function hydrateNoteSearchResults(db: Database.Database, results: SearchResult[]): SearchResult[] {
    const noteResults = results.filter((r) => r.type === 'note');
    if (noteResults.length === 0) return results;

    const ids = noteResults.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const metaRows = db
        .prepare(
            `SELECT id, folder_id, ai_summary, meta_source_hash,
                    CASE WHEN ai_summary <> '' OR meta_source_hash IS NOT NULL THEN content
                         WHEN search_body_ready = 1 THEN substr(search_body, 1, 240)
                         ELSE substr(content, 1, 240) END AS content_or_snippet
             FROM notes WHERE id IN (${placeholders})`,
        )
        .all(...ids) as Array<{
        id: string;
        folder_id: string | null;
        ai_summary: string;
        meta_source_hash: string | null;
        content_or_snippet: string;
    }>;
    const metaById = new Map(metaRows.map((r) => [r.id, r]));
    const folderPathCache = new Map<string, string | null>();
    const getCachedFolderPath = (folderId: string | null): string | null => {
        if (!folderId) return null;
        if (folderPathCache.has(folderId)) return folderPathCache.get(folderId) ?? null;
        const resolved = getFolderBreadcrumbPath(db, folderId);
        folderPathCache.set(folderId, resolved);
        return resolved;
    };

    return results.map((item) => {
        if (item.type !== 'note') return item;
        const meta = metaById.get(item.id);
        if (!meta) return item;
        const summary = meta.ai_summary || '';
        const metaHash = meta.meta_source_hash;
        const needsHash = summary.length > 0 || metaHash !== null;
        const metaStale = needsHash && metaHash !== computeContentHash(meta.content_or_snippet || '');
        const excerpt =
            item.excerpt || summary || stripHtmlToPlainText(meta.content_or_snippet || '').slice(0, 180);
        return {
            ...item,
            excerpt,
            folderPath: getCachedFolderPath(meta.folder_id),
            metaStale,
            linkedHints: buildNoteLinkedHints(db, item.id),
        };
    });
}

export function searchNotesRanked(context: SearchEntityContext): {
    lists: Array<Array<RankedIdItem<SearchResult>>>;
    weights: number[];
} {
    const { db, plan, tagName, after, before, includeArchived, hasText, limit, runSafeFts } = context;
    const params: unknown[] = [];
    const projClause = projectScopeClause('n.project_id', context, params);
    const archivedClause = includeArchived ? '1 = 1' : 'n.archived_at IS NULL';
    const folderClause = context.folderIdFilter ? 'n.folder_id = ?' : '1 = 1';
    if (context.folderIdFilter) params.push(context.folderIdFilter);
    const baseFilter = `n.deleted_at IS NULL AND n.locked = 0 AND ${archivedClause} AND ${projClause} AND ${folderClause}
        AND (? IS NULL OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'note' AND et.entity_id = n.id AND tg.name = ? COLLATE NOCASE))
        AND (? IS NULL OR n.updated_at >= ?) AND (? IS NULL OR n.updated_at < ?)`;
    params.push(tagName, tagName, after, after, before, before);

    const cols = `n.id, n.project_id, n.folder_id, n.title, n.updated_at, n.archived_at,
        n.ai_summary, n.ai_key_facts_json, n.lifecycle_status, n.superseded_by_id`;

    if (!hasText) {
        const rows = db
            .prepare(
                `SELECT ${cols},
                    CASE WHEN n.search_body_ready = 1 THEN substr(n.search_body, 1, 240) ELSE substr(n.content, 1, 240) END AS excerpt
                 FROM notes n WHERE ${baseFilter}
                 ORDER BY n.is_pinned DESC, n.updated_at DESC LIMIT ?`,
            )
            .all(...params, limit) as SearchRow;
        return {
            lists: [
                rows.map((r) => ({ key: `note:${String(r['id'])}`, item: mapNoteRowLightweight(r, false) })),
            ],
            weights: [1],
        };
    }

    // Weighted BM25: title(10) search_terms(8) key_facts(6) summary(5) folder(3) tags(2) body(1) identifiers(4)
    const ftsSql = `SELECT ${cols},
        snippet(note_search, -1, '<mark>', '</mark>', ' … ', 22) AS excerpt,
        bm25(note_search, 0, 0, 10, 8, 6, 5, 3, 2, 1, 4) AS score
        FROM note_search JOIN notes n ON n.id = note_search.note_id
        WHERE note_search MATCH ? AND ${baseFilter}
        ORDER BY score LIMIT ?`;

    const lists: Array<Array<RankedIdItem<SearchResult>>> = [];
    const weights: number[] = [];
    const toRanked = (rows: SearchRow) =>
        rows.map((r) => ({ key: `note:${String(r['id'])}`, item: mapNoteRowLightweight(r, true) }));

    if (plan.phraseFts) {
        const phraseRows = runSafeFts(
            () => db.prepare(ftsSql).all(plan.phraseFts, ...params, limit) as SearchRow,
        );
        if (phraseRows.length) {
            lists.push(toRanked(phraseRows));
            weights.push(1.8);
        }
    }
    const strictRows = runSafeFts(
        () => db.prepare(ftsSql).all(plan.strictFts, ...params, limit) as SearchRow,
    );
    if (strictRows.length) {
        lists.push(toRanked(strictRows));
        weights.push(1.4);
    }
    if (!plan.hasUnknownOperator && plan.contentFts && plan.contentFts !== plan.strictFts) {
        const contentRows = runSafeFts(
            () => db.prepare(ftsSql).all(plan.contentFts, ...params, limit) as SearchRow,
        );
        if (contentRows.length) {
            lists.push(toRanked(contentRows));
            weights.push(1.1);
        }
    }

    const primaryCount = new Set(lists.flat().map((e) => e.key)).size;
    if (primaryCount < 5 && !plan.hasUnknownOperator && plan.relaxedFts && plan.contentTokens.length > 1) {
        const relaxedRows = runSafeFts(
            () => db.prepare(ftsSql).all(plan.relaxedFts, ...params, limit) as SearchRow,
        );
        if (relaxedRows.length) {
            lists.push(toRanked(relaxedRows));
            weights.push(0.6);
        }
    }

    // Trigram fallback ONLY runs when primary BM25 recall is sparse (avoids O(N) LIKE scans).
    const afterRelaxedCount = new Set(lists.flat().map((e) => e.key)).size;
    if (afterRelaxedCount < 5) {
        const trigramQuery = buildTrigramQuery(context.filters.text);
        if (trigramQuery) {
            const triSql = `SELECT ${cols},
                snippet(note_search_trigram, -1, '<mark>', '</mark>', ' … ', 22) AS excerpt,
                bm25(note_search_trigram, 0, 0, 6, 1) AS score
                FROM note_search_trigram JOIN notes n ON n.id = note_search_trigram.note_id
                WHERE note_search_trigram MATCH ? AND ${baseFilter}
                ORDER BY score LIMIT ?`;
            const triRows = runSafeFts(
                () => db.prepare(triSql).all(trigramQuery, ...params, limit) as SearchRow,
            );
            if (triRows.length) {
                lists.push(toRanked(triRows));
                weights.push(0.75);
            }
        } else if (context.filters.text.trim().length > 0) {
            const likeRows = db
                .prepare(
                    `SELECT ${cols}, substr(n.search_body, 1, 240) AS excerpt
                     FROM notes n WHERE ${baseFilter}
                     AND (lower(n.title) LIKE ? ESCAPE '\\' OR lower(n.search_body) LIKE ? ESCAPE '\\')
                     ORDER BY n.updated_at DESC LIMIT ?`,
                )
                .all(...params, context.escapedRaw, context.escapedRaw, limit) as SearchRow;
            if (likeRows.length) {
                lists.push(
                    likeRows.map((r) => ({
                        key: `note:${String(r['id'])}`,
                        item: mapNoteRowLightweight(r, false),
                    })),
                );
                weights.push(0.5);
            }
        }
    }

    return { lists, weights };
}

export function searchTasksRanked(context: SearchEntityContext): {
    lists: Array<Array<RankedIdItem<SearchResult>>>;
    weights: number[];
} {
    const { db, filters, plan, tagName, after, before, includeArchived, hasText, limit, runSafeFts } =
        context;
    const params: unknown[] = [];
    const projClause = projectScopeClause('t.project_id', context, params);
    const archivedClause = includeArchived ? '1 = 1' : 't.archived_at IS NULL';
    const statusFilter =
        filters.status === 'blocked'
            ? "t.status = 'blocked'"
            : filters.status === 'completed'
              ? "t.status = 'completed'"
              : filters.status === 'in_progress'
                ? "t.status = 'in_progress'"
                : filters.status === 'overdue'
                  ? "t.status NOT IN ('completed', 'cancelled') AND ((t.due_date IS NOT NULL AND t.due_date < date('now', 'localtime')) OR (t.due_date IS NULL AND t.due_at IS NOT NULL AND t.due_at < ?))"
                  : '1 = 1';
    const taskFilter = `t.deleted_at IS NULL AND ${archivedClause} AND ${projClause}
        AND (? IS NULL OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'task' AND et.entity_id = t.id AND tg.name = ? COLLATE NOCASE))
        AND (? IS NULL OR t.updated_at >= ?) AND (? IS NULL OR t.updated_at < ?) AND ${statusFilter}`;
    params.push(tagName, tagName, after, after, before, before);
    if (filters.status === 'overdue') params.push(new Date().toISOString());

    const mapTask = (r: Record<string, unknown>): RankedIdItem<SearchResult> => ({
        key: `task:${String(r['id'])}`,
        item: {
            id: String(r['id']),
            type: 'task',
            title: String(r['title']),
            excerpt: String(r['excerpt'] ?? ''),
            projectId: String(r['project_id']),
            updatedAt: String(r['updated_at']),
            archived: Boolean(r['archived_at']),
            lifecycleStatus: String(r['status'] ?? ''),
        },
    });

    if (!hasText) {
        const rows = db
            .prepare(
                `SELECT t.id, t.project_id, t.title, t.status, t.updated_at, t.archived_at, substr(t.description, 1, 180) AS excerpt
                 FROM tasks t WHERE ${taskFilter} ORDER BY t.updated_at DESC LIMIT ?`,
            )
            .all(...params, limit) as SearchRow;
        return { lists: [rows.map(mapTask)], weights: [1] };
    }
    const ftsSql = `SELECT t.id, t.project_id, t.title, t.status, t.updated_at, t.archived_at,
        snippet(task_search, -1, '<mark>', '</mark>', ' … ', 20) AS excerpt,
        bm25(task_search, 0, 0, 8, 2, 4) AS score
        FROM task_search JOIN tasks t ON t.id = task_search.task_id
        WHERE task_search MATCH ? AND ${taskFilter} ORDER BY score LIMIT ?`;
    const lists: Array<Array<RankedIdItem<SearchResult>>> = [];
    const weights: number[] = [];
    const strictRows = runSafeFts(
        () => db.prepare(ftsSql).all(plan.strictFts, ...params, limit) as SearchRow,
    );
    if (strictRows.length) {
        lists.push(strictRows.map(mapTask));
        weights.push(1.3);
    }
    if (!plan.hasUnknownOperator && plan.contentFts && plan.contentFts !== plan.strictFts) {
        const contentRows = runSafeFts(
            () => db.prepare(ftsSql).all(plan.contentFts, ...params, limit) as SearchRow,
        );
        if (contentRows.length) {
            lists.push(contentRows.map(mapTask));
            weights.push(1.0);
        }
    }
    if (!lists.length && !plan.hasUnknownOperator && plan.relaxedFts && plan.contentTokens.length > 1) {
        const relaxedRows = runSafeFts(
            () => db.prepare(ftsSql).all(plan.relaxedFts, ...params, limit) as SearchRow,
        );
        if (relaxedRows.length) {
            lists.push(relaxedRows.map(mapTask));
            weights.push(0.55);
        }
    }
    return { lists, weights };
}

export function searchDocumentsRanked(context: SearchEntityContext): {
    lists: Array<Array<RankedIdItem<SearchResult>>>;
    weights: number[];
} {
    const { db, filters, plan, tagName, after, before, includeArchived, hasText, limit, runSafeFts } =
        context;
    const params: unknown[] = [];
    const projClause = projectScopeClause('d.project_id', context, params);
    const archivedClause = includeArchived ? '1 = 1' : 'd.archived_at IS NULL';
    const docFilter = `d.deleted_at IS NULL AND d.is_encrypted = 0 AND ${archivedClause} AND ${projClause}
        AND (? IS NULL OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'document' AND et.entity_id = d.id AND tg.name = ? COLLATE NOCASE))
        AND (? IS NULL OR d.extension = ?) AND (? IS NULL OR d.updated_at >= ?) AND (? IS NULL OR d.updated_at < ?)`;
    params.push(
        tagName,
        tagName,
        filters.extension ?? null,
        filters.extension ?? null,
        after,
        after,
        before,
        before,
    );
    const mapDoc = (r: Record<string, unknown>): RankedIdItem<SearchResult> => ({
        key: `document:${String(r['id'])}`,
        item: {
            id: String(r['id']),
            type: 'document',
            title: String(r['title']),
            excerpt: String(r['excerpt'] ?? ''),
            projectId: r['project_id'] ? String(r['project_id']) : null,
            updatedAt: String(r['updated_at']),
            archived: Boolean(r['archived_at']),
        },
    });
    if (!hasText) {
        const rows = db
            .prepare(
                `SELECT d.id, d.project_id, d.title, d.updated_at, d.archived_at, substr(d.extracted_text, 1, 180) AS excerpt
                 FROM documents d WHERE ${docFilter} ORDER BY d.updated_at DESC LIMIT ?`,
            )
            .all(...params, limit) as SearchRow;
        return { lists: [rows.map(mapDoc)], weights: [1] };
    }
    const ftsSql = `SELECT d.id, d.project_id, d.title, d.updated_at, d.archived_at,
        snippet(document_search, -1, '<mark>', '</mark>', ' … ', 20) AS excerpt,
        bm25(document_search, 0, 0, 8, 1) AS score
        FROM document_search JOIN documents d ON d.id = document_search.document_id
        WHERE document_search MATCH ? AND ${docFilter} ORDER BY score LIMIT ?`;
    const rows = runSafeFts(
        () => db.prepare(ftsSql).all(plan.contentFts || plan.strictFts, ...params, limit) as SearchRow,
    );
    return { lists: rows.length ? [rows.map(mapDoc)] : [], weights: rows.length ? [1.0] : [] };
}

export function searchContactsRanked(context: SearchEntityContext): {
    lists: Array<Array<RankedIdItem<SearchResult>>>;
    weights: number[];
} {
    const { db, plan, projectParam, tagName, after, before, hasText, limit, runSafeFts } = context;
    const contactFilter = `c.deleted_at IS NULL
        AND (? IS NULL OR EXISTS (SELECT 1 FROM project_contacts pc WHERE pc.contact_id = c.id AND pc.project_id = ?))
        AND (? IS NULL OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'contact' AND et.entity_id = c.id AND tg.name = ? COLLATE NOCASE))
        AND (? IS NULL OR c.updated_at >= ?) AND (? IS NULL OR c.updated_at < ?)`;
    const params = [projectParam, projectParam, tagName, tagName, after, after, before, before];
    const mapContact = (r: Record<string, unknown>): RankedIdItem<SearchResult> => ({
        key: `contact:${String(r['id'])}`,
        item: {
            id: String(r['id']),
            type: 'contact',
            title: String(r['name']),
            excerpt: [String(r['role'] ?? ''), String(r['company'] ?? ''), String(r['excerpt'] ?? '')]
                .filter(Boolean)
                .join(' · ')
                .slice(0, 240),
            projectId: projectParam,
            updatedAt: String(r['updated_at']),
        },
    });
    if (!hasText) {
        const rows = db
            .prepare(
                `SELECT c.id, c.name, c.company, c.role, c.updated_at, substr(c.notes, 1, 180) AS excerpt
                 FROM contacts c WHERE ${contactFilter} ORDER BY c.updated_at DESC LIMIT ?`,
            )
            .all(...params, limit) as SearchRow;
        return { lists: [rows.map(mapContact)], weights: [1] };
    }
    const ftsSql = `SELECT c.id, c.name, c.company, c.role, c.updated_at,
        snippet(contact_search, -1, '<mark>', '</mark>', ' … ', 18) AS excerpt,
        bm25(contact_search, 0, 8, 3, 2, 2, 1, 1, 1) AS score
        FROM contact_search JOIN contacts c ON c.id = contact_search.contact_id
        WHERE contact_search MATCH ? AND ${contactFilter} ORDER BY score LIMIT ?`;
    const rows = runSafeFts(
        () => db.prepare(ftsSql).all(plan.contentFts || plan.strictFts, ...params, limit) as SearchRow,
    );
    return { lists: rows.length ? [rows.map(mapContact)] : [], weights: rows.length ? [1.0] : [] };
}

export function searchProjectsRanked(context: SearchEntityContext): {
    lists: Array<Array<RankedIdItem<SearchResult>>>;
    weights: number[];
} {
    const { db, plan, tagName, after, before, hasText, limit, runSafeFts } = context;
    const params: unknown[] = [];
    const projClause = projectScopeClause('p.id', context, params);
    const projFilter = `p.deleted_at IS NULL AND ${projClause}
        AND (? IS NULL OR EXISTS (SELECT 1 FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'project' AND et.entity_id = p.id AND tg.name = ? COLLATE NOCASE))
        AND (? IS NULL OR p.updated_at >= ?) AND (? IS NULL OR p.updated_at < ?)`;
    params.push(tagName, tagName, after, after, before, before);
    const mapProj = (r: Record<string, unknown>): RankedIdItem<SearchResult> => ({
        key: `project:${String(r['id'])}`,
        item: {
            id: String(r['id']),
            type: 'project',
            title: String(r['name']),
            excerpt: String(r['excerpt'] ?? r['description'] ?? '').slice(0, 180),
            projectId: String(r['id']),
            updatedAt: String(r['updated_at']),
            lifecycleStatus: String(r['status'] ?? ''),
        },
    });
    if (!hasText) {
        const rows = db
            .prepare(
                `SELECT p.id, p.name, p.status, p.description, p.updated_at FROM projects p
                 WHERE ${projFilter} ORDER BY p.updated_at DESC LIMIT ?`,
            )
            .all(...params, limit) as SearchRow;
        return { lists: [rows.map(mapProj)], weights: [1] };
    }
    const ftsSql = `SELECT p.id, p.name, p.status, p.description, p.updated_at,
        snippet(project_search, -1, '<mark>', '</mark>', ' … ', 18) AS excerpt,
        bm25(project_search, 0, 10, 6, 2) AS score
        FROM project_search JOIN projects p ON p.id = project_search.project_id
        WHERE project_search MATCH ? AND ${projFilter} ORDER BY score LIMIT ?`;
    const rows = runSafeFts(
        () => db.prepare(ftsSql).all(plan.contentFts || plan.strictFts, ...params, limit) as SearchRow,
    );
    return { lists: rows.length ? [rows.map(mapProj)] : [], weights: rows.length ? [1.2] : [] };
}

export function countHiddenNotes(
    db: Database.Database,
    projectId: string | null,
): { archived: number; locked: number } {
    const row = db
        .prepare(
            `SELECT
                coalesce(sum(CASE WHEN archived_at IS NOT NULL AND locked = 0 THEN 1 ELSE 0 END), 0) AS archived,
                coalesce(sum(CASE WHEN locked = 1 THEN 1 ELSE 0 END), 0) AS locked
             FROM notes
             WHERE deleted_at IS NULL AND (? IS NULL OR project_id = ?)`,
        )
        .get(projectId, projectId) as { archived: number; locked: number };
    return { archived: Number(row?.archived ?? 0), locked: Number(row?.locked ?? 0) };
}
