import type Database from 'better-sqlite3';
import { escapeLikeQuery } from '../../../domain/pagination.ts';
import { resolveTimeWindow, type TimeWindowPreset } from '../../../domain/search-text.ts';

export type ProjectResolution =
    | { ok: true; project: { id: string; name: string; slug: string | null; cloudMcpAllowed: boolean } }
    | {
          ok: false;
          error: 'not_found' | 'ambiguous_project';
          candidates: Array<{ id: string; name: string; updatedAt: string; noteCount: number }>;
      };

/** Case/slug/alias-insensitive project resolver returning explicit ambiguity candidates instead of guessing. */
export function resolveProjectHint(
    db: Database.Database,
    hint: string,
    options: { cloudMcpOnly?: boolean; allowedProjectIds?: string[] | null } = {},
): ProjectResolution {
    const clean = hint.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean);
    const guard = (row: { id: string; cloud_mcp_allowed: number }): boolean => {
        if (options.cloudMcpOnly && !row.cloud_mcp_allowed) return false;
        if (options.allowedProjectIds && !options.allowedProjectIds.includes(row.id)) return false;
        return true;
    };
    const rawExact = isUuid
        ? (db
              .prepare(
                  'SELECT id, name, slug, cloud_mcp_allowed FROM projects WHERE id = ? AND deleted_at IS NULL',
              )
              .all(clean) as Array<{
              id: string;
              name: string;
              slug: string | null;
              cloud_mcp_allowed: number;
          }>)
        : (db
              .prepare(
                  `SELECT id, name, slug, cloud_mcp_allowed FROM projects
                   WHERE deleted_at IS NULL AND (name = ? COLLATE NOCASE OR slug = ? COLLATE NOCASE)`,
              )
              .all(clean, clean) as Array<{
              id: string;
              name: string;
              slug: string | null;
              cloud_mcp_allowed: number;
          }>);
    const exact = rawExact.filter(guard);
    if (exact.length === 1) {
        const p = exact[0]!;
        return {
            ok: true,
            project: { id: p.id, name: p.name, slug: p.slug, cloudMcpAllowed: Boolean(p.cloud_mcp_allowed) },
        };
    }
    const pattern = `%${escapeLikeQuery(clean)}%`;
    const candidates = (
        db
            .prepare(
                `SELECT p.id, p.name, p.slug, p.cloud_mcp_allowed, p.updated_at,
                 (SELECT count(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_count
                 FROM projects p
                 WHERE p.deleted_at IS NULL AND (p.name LIKE ? ESCAPE '\\' OR p.slug LIKE ? ESCAPE '\\' OR p.aliases_json LIKE ? ESCAPE '\\')
                 ORDER BY p.updated_at DESC LIMIT 5`,
            )
            .all(pattern, pattern, pattern) as Array<{
            id: string;
            name: string;
            slug: string | null;
            cloud_mcp_allowed: number;
            updated_at: string;
            note_count: number;
        }>
    ).filter(guard);
    if (candidates.length === 1) {
        const p = candidates[0]!;
        return {
            ok: true,
            project: { id: p.id, name: p.name, slug: p.slug, cloudMcpAllowed: Boolean(p.cloud_mcp_allowed) },
        };
    }
    if (candidates.length > 1) {
        return {
            ok: false,
            error: 'ambiguous_project',
            candidates: candidates.map((c) => ({
                id: c.id,
                name: c.name,
                updatedAt: c.updated_at,
                noteCount: Number(c.note_count),
            })),
        };
    }
    return { ok: false, error: 'not_found', candidates: [] };
}

/** Ultra-compact workspace overview (~400 tokens) returned when user asks a vague prompt with no filters. */
export function getWorkspacePulse(
    db: Database.Database,
    options: {
        cloudMcpOnly?: boolean | undefined;
        allowedProjectIds?: string[] | null | undefined;
        timeZone?: string | undefined;
    } = {},
): Record<string, unknown> {
    const window = resolveTimeWindow('last_48_hours', options.timeZone);
    const projectRows = (
        db
            .prepare(
                `SELECT p.id, p.name, p.status, p.cloud_mcp_allowed, p.updated_at,
                 (SELECT count(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL AND n.archived_at IS NULL) AS notes,
                 (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status NOT IN ('completed','cancelled')) AS open_tasks,
                 (SELECT count(*) FROM task_blockers tb JOIN tasks t ON t.id = tb.task_id WHERE t.project_id = p.id AND t.deleted_at IS NULL AND tb.resolved_at IS NULL) AS blocked
                 FROM projects p WHERE p.deleted_at IS NULL AND p.status != 'archived'
                 ORDER BY p.updated_at DESC LIMIT 15`,
            )
            .all() as Array<Record<string, unknown>>
    ).filter((p) => {
        if (options.cloudMcpOnly && !p['cloud_mcp_allowed']) return false;
        if (options.allowedProjectIds && !options.allowedProjectIds.includes(String(p['id']))) return false;
        return true;
    });
    const recentActivityCount = Number(
        (
            db
                .prepare('SELECT count(*) AS n FROM activity_events WHERE created_at >= ?')
                .get(window.startIso) as { n: number }
        ).n,
    );
    const activeTimer = db
        .prepare(
            `SELECT t.id AS taskId, t.title AS taskTitle, p.name AS projectName, te.started_at AS startedAt
             FROM time_entries te JOIN tasks t ON t.id = te.task_id JOIN projects p ON p.id = t.project_id
             WHERE te.is_active = 1 AND t.deleted_at IS NULL LIMIT 1`,
        )
        .get() as Record<string, unknown> | undefined;
    return {
        activeProjects: projectRows.map((p) => ({
            id: p['id'],
            name: p['name'],
            notes: Number(p['notes']),
            openTasks: Number(p['open_tasks']),
            blocked: Number(p['blocked']),
            updatedAt: p['updated_at'],
        })),
        activeTimer: activeTimer ?? null,
        recentActivityCount48h: recentActivityCount,
        hint: 'Use work_digest({ project, window: "yesterday" | "today" | "last_7_days" }) to inspect project work, or search({ query, queries[], scope: "all_time" }) to answer specific questions.',
    };
}

/** Single-call bounded digest for prompts like "In StayLuxe, check yesterday's work". */
export function getWorkDigest(
    db: Database.Database,
    input: {
        projectId?: string | null | undefined;
        window?: TimeWindowPreset | { from: string; to?: string | undefined } | undefined;
        timeZone?: string | undefined;
    },
): Record<string, unknown> {
    const resolved = resolveTimeWindow(input.window ?? 'last_7_days', input.timeZone);
    const pid = input.projectId ?? null;
    const notes = db
        .prepare(
            `SELECT id, title, ai_summary, lifecycle_status, updated_at FROM notes
             WHERE deleted_at IS NULL AND locked = 0 AND archived_at IS NULL
               AND (? IS NULL OR project_id = ?)
               AND updated_at >= ? AND updated_at < ?
             ORDER BY updated_at DESC LIMIT 15`,
        )
        .all(pid, pid, resolved.startIso, resolved.endIso) as Array<Record<string, unknown>>;
    const totalNotesInWindow = Number(
        (
            db
                .prepare(
                    `SELECT count(*) AS n FROM notes WHERE deleted_at IS NULL AND locked = 0 AND archived_at IS NULL
                     AND (? IS NULL OR project_id = ?) AND updated_at >= ? AND updated_at < ?`,
                )
                .get(pid, pid, resolved.startIso, resolved.endIso) as { n: number }
        ).n,
    );
    const tasks = db
        .prepare(
            `SELECT id, title, status, priority, updated_at FROM tasks
             WHERE deleted_at IS NULL AND (? IS NULL OR project_id = ?)
               AND updated_at >= ? AND updated_at < ?
             ORDER BY updated_at DESC LIMIT 15`,
        )
        .all(pid, pid, resolved.startIso, resolved.endIso) as Array<Record<string, unknown>>;
    const blockers = db
        .prepare(
            `SELECT t.title AS taskTitle, tb.reason, c.name AS waitingOn, tb.follow_up_at AS followUpAt
             FROM task_blockers tb JOIN tasks t ON t.id = tb.task_id
             LEFT JOIN contacts c ON c.id = tb.waiting_contact_id
             WHERE t.deleted_at IS NULL AND tb.resolved_at IS NULL AND (? IS NULL OR t.project_id = ?)
             ORDER BY tb.created_at DESC LIMIT 10`,
        )
        .all(pid, pid) as Array<Record<string, unknown>>;
    const timeRow = db
        .prepare(
            `SELECT coalesce(sum(te.duration_seconds), 0) AS total_seconds, count(*) AS entry_count
             FROM time_entries te JOIN tasks t ON t.id = te.task_id
             WHERE t.deleted_at IS NULL AND (? IS NULL OR t.project_id = ?)
               AND te.started_at >= ? AND te.started_at < ?`,
        )
        .get(pid, pid, resolved.startIso, resolved.endIso) as { total_seconds: number; entry_count: number };
    const hidden = db
        .prepare(
            `SELECT
                coalesce(sum(CASE WHEN archived_at IS NOT NULL AND locked = 0 THEN 1 ELSE 0 END), 0) AS archived,
                coalesce(sum(CASE WHEN locked = 1 THEN 1 ELSE 0 END), 0) AS locked
             FROM notes WHERE deleted_at IS NULL AND (? IS NULL OR project_id = ?)`,
        )
        .get(pid, pid) as { archived: number; locked: number };
    return {
        window: resolved.label,
        timeZone: resolved.timeZone,
        notesUpdated: notes.map((n) => ({
            id: n['id'],
            title: n['title'],
            summary: n['ai_summary'] || undefined,
            status: n['lifecycle_status'],
            updatedAt: n['updated_at'],
        })),
        totalNotesInWindow,
        tasksUpdated: tasks,
        openBlockers: blockers,
        timeLoggedMinutes: Math.round(Number(timeRow.total_seconds ?? 0) / 60),
        timeEntryCount: Number(timeRow.entry_count ?? 0),
        hidden: { archived: Number(hidden.archived), locked: Number(hidden.locked) },
        ...(totalNotesInWindow > 15
            ? { suggestNarrowBy: ['folder', 'tag', 'search({ query, scope: "all_time" })'] }
            : {}),
    };
}
