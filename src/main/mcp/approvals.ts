import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { EntityType, WorkspaceMutationTopic } from '../../shared/contracts.js';

export const APPROVAL_GATED_ACTIONS = new Set([
    // Deletes, bulk mutations, & overwrites (14)
    'projects:trash',
    'projects:archive',
    'folders:delete',
    'notes_write:trash',
    'notes_write:bulk',
    'notes_write:restore_version',
    'tasks:trash',
    'tasks:bulk',
    'contacts_docs:trash_contact',
    'contacts_docs:trash_doc',
    'contacts_docs:bulk_docs',
    'ops:delete_tag',
    'ops:delete_template',
    'ops:delete_time_entry',
    // Global settings, AI caches, & background jobs (5)
    'ops:set_ui_setting',
    'ops:ai_clear_semantic',
    'ops:ai_clear_summary_cache',
    'ops:enqueue_job',
    'ops:cancel_job',
]);

export const APPROVAL_DELETE_SCOPE_ACTIONS = new Set([
    'projects:trash',
    'folders:delete',
    'notes_write:trash',
    'tasks:trash',
    'contacts_docs:trash_contact',
    'contacts_docs:trash_doc',
    'ops:delete_tag',
    'ops:delete_template',
    'ops:delete_time_entry',
    'ops:ai_clear_semantic',
    'ops:ai_clear_summary_cache',
]);

export const SAFE_UI_SETTING_KEYS = new Set(['theme', 'notifications.inApp', 'notifications.webPush']);
export const ENQUEUEABLE_JOBS = new Set([
    'search.rebuild',
    'storage.audit',
    'maintenance.optimize',
    'semantic.index',
    'semantic.sync',
    'ai.summarize',
]);

export function getApprovalActionKey(toolName: string, args: Record<string, unknown>): string {
    const action = typeof args['action'] === 'string' ? args['action'] : '';
    return action ? `${toolName}:${action}` : toolName;
}

export function sanitizeArgsForApproval(args: Record<string, unknown>): Record<string, unknown> {
    const copy: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(args)) {
        if (key === 'idempotencyKey' || key === 'approvalId') continue;
        copy[key] = value;
    }
    return copy;
}

function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(value as Record<string, unknown>).sort()) {
            const inner = (value as Record<string, unknown>)[key];
            if (inner !== undefined) sorted[key] = canonicalize(inner);
        }
        return sorted;
    }
    return value;
}

export function computeApprovalFingerprint(toolKey: string, payload: Record<string, unknown>): string {
    if (toolKey === 'secrets_meta:request_reveal') {
        return `secret:${String(payload['secretBlockId'] ?? '')}`;
    }
    if (toolKey === 'trash:purge') {
        return `purge:${String(payload['entityType'] ?? '')}:${String(payload['entityId'] ?? '')}`;
    }
    if (toolKey === 'trash:empty') {
        return 'empty:all';
    }
    const rawArgs =
        payload['args'] && typeof payload['args'] === 'object'
            ? (payload['args'] as Record<string, unknown>)
            : payload;
    const withoutVolatile = sanitizeArgsForApproval(rawArgs);
    delete withoutVolatile['reason'];
    const digest = createHash('sha256')
        .update(JSON.stringify(canonicalize(withoutVolatile)), 'utf8')
        .digest('hex')
        .slice(0, 24);
    return `action:${toolKey}:${digest}`;
}

export function getApprovalRequiredScope(
    toolKey: string,
    args: Record<string, unknown>,
): 'devledger:write' | 'devledger:delete' {
    if (APPROVAL_DELETE_SCOPE_ACTIONS.has(toolKey)) return 'devledger:delete';
    if (toolKey === 'notes_write:bulk' || toolKey === 'tasks:bulk' || toolKey === 'contacts_docs:bulk_docs') {
        const bulk = args['bulkAction'] as { type?: unknown } | undefined;
        return bulk?.type === 'delete' ? 'devledger:delete' : 'devledger:write';
    }
    return 'devledger:write';
}

export function getApprovalMutationTopics(toolKey: string): WorkspaceMutationTopic[] {
    if (toolKey.startsWith('projects:')) return ['project', 'note', 'task', 'document', 'trash'];
    if (toolKey.startsWith('folders:')) return ['note', 'trash'];
    if (toolKey.startsWith('notes_write:')) return ['note', 'trash'];
    if (toolKey.startsWith('tasks:')) return ['task', 'trash'];
    if (toolKey.startsWith('contacts_docs:')) return ['contact', 'document', 'trash'];
    if (toolKey === 'ops:delete_tag') return ['tag'];
    if (toolKey === 'ops:delete_template') return ['template', 'settings'];
    if (toolKey === 'ops:delete_time_entry') return ['timer'];
    if (toolKey.startsWith('ops:')) return ['settings'];
    if (toolKey.startsWith('trash:')) return ['trash', 'project', 'note', 'task', 'document', 'contact'];
    return [];
}

function asStr(value: unknown): string {
    return typeof value === 'string' && value.trim() ? value.trim() : '';
}

function queryEntityMeta(
    db: Database.Database,
    entityType: string,
    entityId: string,
): {
    title: string;
    locked: boolean;
    projectId?: string | undefined;
    projectName?: string | undefined;
} | null {
    const tableMap: Record<string, { table: string; col: string; hasProject: boolean; hasLocked: boolean }> =
        {
            note: { table: 'notes', col: 'title', hasProject: true, hasLocked: true },
            task: { table: 'tasks', col: 'title', hasProject: true, hasLocked: false },
            document: { table: 'documents', col: 'title', hasProject: true, hasLocked: false },
            project: { table: 'projects', col: 'name', hasProject: false, hasLocked: false },
            contact: { table: 'contacts', col: 'name', hasProject: false, hasLocked: false },
            folder: { table: 'note_folders', col: 'name', hasProject: true, hasLocked: false },
            tag: { table: 'tags', col: 'name', hasProject: false, hasLocked: false },
            template: { table: 'note_templates', col: 'name', hasProject: false, hasLocked: false },
        };
    const spec = tableMap[entityType];
    if (!spec || !entityId) return null;
    try {
        const sql = spec.hasProject
            ? `SELECT e.${spec.col} AS label, ${spec.hasLocked ? 'e.locked' : '0'} AS locked, e.project_id AS project_id, p.name AS project_name
               FROM ${spec.table} e LEFT JOIN projects p ON p.id = e.project_id WHERE e.id = ?`
            : `SELECT ${spec.col} AS label, 0 AS locked, NULL AS project_id, NULL AS project_name FROM ${spec.table} WHERE id = ?`;
        const rec = db.prepare(sql).get(entityId) as
            | { label: string; locked: number; project_id: string | null; project_name: string | null }
            | undefined;
        if (!rec) return null;
        return {
            title: rec.locked ? 'Locked note' : rec.label || `Untitled ${entityType}`,
            locked: Boolean(rec.locked),
            projectId: rec.project_id ?? undefined,
            projectName: rec.project_name ?? undefined,
        };
    } catch {
        return null;
    }
}

export interface ApprovalDisplayMeta {
    actionLabel?: string | undefined;
    targetLabel?: string | undefined;
    noteTitle?: string | undefined;
    projectName?: string | undefined;
    targetEntityType?: EntityType | undefined;
    targetEntityId?: string | undefined;
    noteId?: string | undefined;
    projectId?: string | undefined;
    reason?: string | undefined;
}

const ACTION_LABELS: Record<string, string> = {
    'projects:trash': 'Move project to Trash',
    'projects:archive': 'Archive project',
    'folders:delete': 'Delete folder',
    'notes_write:trash': 'Move note to Trash',
    'notes_write:bulk': 'Bulk update notes',
    'notes_write:restore_version': 'Restore previous note version',
    'tasks:trash': 'Move task to Trash',
    'tasks:bulk': 'Bulk update tasks',
    'contacts_docs:trash_contact': 'Move contact to Trash',
    'contacts_docs:trash_doc': 'Move document to Trash',
    'contacts_docs:bulk_docs': 'Bulk update documents',
    'ops:delete_tag': 'Delete tag',
    'ops:delete_template': 'Delete note template',
    'ops:delete_time_entry': 'Delete time entry',
    'ops:set_ui_setting': 'Change app setting',
    'ops:ai_clear_semantic': 'Clear semantic search index',
    'ops:ai_clear_summary_cache': 'Clear AI summary cache',
    'ops:enqueue_job': 'Queue background job',
    'ops:cancel_job': 'Cancel background job',
};

export function describeApproval(
    db: Database.Database,
    toolName: string,
    actionSummary: string,
    payload: Record<string, unknown>,
): ApprovalDisplayMeta {
    const args =
        payload['args'] && typeof payload['args'] === 'object'
            ? (payload['args'] as Record<string, unknown>)
            : {};
    let actionLabel: string | undefined = ACTION_LABELS[toolName];
    let targetLabel: string | undefined;
    let noteTitle: string | undefined;
    let projectName: string | undefined;
    let targetEntityType: EntityType | undefined;
    let targetEntityId: string | undefined;
    let noteId: string | undefined;
    let projectId: string | undefined;
    let reason: string | undefined = asStr(payload['reason']) || asStr(args['reason']) || undefined;

    if (toolName === 'secrets_meta:request_reveal') {
        const secretId = asStr(payload['secretBlockId']);
        if (!reason) {
            const colonIdx = actionSummary.indexOf('): ');
            const fallbackIdx = colonIdx === -1 ? actionSummary.indexOf(': ') : colonIdx + 1;
            if (fallbackIdx !== -1) {
                const extracted = actionSummary.slice(fallbackIdx + 2).trim();
                if (extracted && extracted !== 'requested by LLM') reason = extracted;
            }
        }
        const meta = secretId
            ? (db
                  .prepare(
                      `SELECT s.label, s.kind, n.id AS note_id, n.title AS note_title, n.locked AS note_locked, n.project_id AS project_id, p.name AS project_name
                       FROM note_secret_blocks s
                       JOIN notes n ON n.id = s.note_id
                       LEFT JOIN projects p ON p.id = n.project_id
                       WHERE s.id = ?`,
                  )
                  .get(secretId) as
                  | {
                        label: string;
                        kind: string;
                        note_id: string;
                        note_title: string;
                        note_locked: number;
                        project_id: string | null;
                        project_name: string | null;
                    }
                  | undefined)
            : undefined;
        if (meta) {
            actionLabel =
                meta.kind === 'env'
                    ? 'Share redacted .env variable names (no values)'
                    : 'Secret block access request';
            targetLabel = `${meta.label} (${meta.kind})`;
            noteId = meta.note_id;
            noteTitle = meta.note_locked ? 'Locked note' : meta.note_title || 'Untitled note';
            projectId = meta.project_id ?? undefined;
            projectName = meta.project_name ?? undefined;
            targetEntityType = 'note';
            targetEntityId = meta.note_id;
        } else {
            actionLabel = 'Share redacted .env variable names (no values)';
            if (secretId) targetLabel = `Secret block ${secretId.slice(0, 8)}…`;
        }
        return {
            actionLabel,
            targetLabel,
            noteTitle,
            projectName,
            targetEntityType,
            targetEntityId,
            noteId,
            projectId,
            reason,
        };
    }

    if (toolName === 'trash:purge') {
        actionLabel = 'Permanently delete from Trash';
        const entityType = asStr(payload['entityType']);
        const entityId = asStr(payload['entityId']);
        const rec = queryEntityMeta(db, entityType, entityId);
        if (
            entityType === 'project' ||
            entityType === 'note' ||
            entityType === 'task' ||
            entityType === 'document' ||
            entityType === 'contact'
        ) {
            targetEntityType = entityType;
            targetEntityId = entityId || undefined;
        }
        if (rec) {
            targetLabel = `${entityType}: ${rec.title}`;
            if (entityType === 'note') {
                noteTitle = rec.title;
                noteId = entityId;
            }
            projectId = entityType === 'project' ? entityId : rec.projectId;
            projectName = rec.projectName;
        } else if (entityType && entityId) {
            targetLabel = `${entityType} (${entityId.slice(0, 8)}…)`;
        }
        return {
            actionLabel,
            targetLabel,
            noteTitle,
            projectName,
            targetEntityType,
            targetEntityId,
            noteId,
            projectId,
            reason,
        };
    }

    if (toolName === 'trash:empty') {
        return {
            actionLabel: 'Permanently empty Trash',
            targetLabel: 'All trashed items',
            reason,
        };
    }

    const id = asStr(args['id']) || asStr(args['taskId']) || asStr(args['tagId']);
    switch (toolName) {
        case 'projects:trash':
        case 'projects:archive': {
            const rec = queryEntityMeta(db, 'project', id);
            const mode =
                toolName === 'projects:trash'
                    ? asStr(args['mode']) === 'detach'
                        ? 'detach'
                        : 'cascade'
                    : '';
            targetLabel = rec
                ? `project: ${rec.title}${mode ? ` (${mode})` : ''}`
                : `project (${id.slice(0, 8)}…)`;
            projectName = rec?.title;
            if (id) {
                targetEntityType = 'project';
                targetEntityId = id;
                projectId = id;
            }
            break;
        }
        case 'folders:delete': {
            const rec = queryEntityMeta(db, 'folder', id);
            const mode = asStr(args['mode']) === 'trash_notes' ? 'trash_notes' : 'reparent_notes';
            targetLabel = rec ? `folder: ${rec.title} (${mode})` : `folder (${id.slice(0, 8)}…)`;
            projectName = rec?.projectName;
            projectId = rec?.projectId;
            break;
        }
        case 'notes_write:trash':
        case 'notes_write:restore_version': {
            const rec = queryEntityMeta(db, 'note', id);
            const ver =
                toolName === 'notes_write:restore_version' ? ` (v${String(args['version'] ?? '?')})` : '';
            targetLabel = rec ? `note: ${rec.title}${ver}` : `note (${id.slice(0, 8)}…)${ver}`;
            noteTitle = rec?.title;
            projectName = rec?.projectName;
            projectId = rec?.projectId;
            if (id) {
                targetEntityType = 'note';
                targetEntityId = id;
                noteId = id;
            }
            break;
        }
        case 'tasks:trash': {
            const rec = queryEntityMeta(db, 'task', id);
            targetLabel = rec ? `task: ${rec.title}` : `task (${id.slice(0, 8)}…)`;
            projectName = rec?.projectName;
            projectId = rec?.projectId;
            if (id) {
                targetEntityType = 'task';
                targetEntityId = id;
            }
            break;
        }
        case 'contacts_docs:trash_contact': {
            const rec = queryEntityMeta(db, 'contact', id);
            targetLabel = rec ? `contact: ${rec.title}` : `contact (${id.slice(0, 8)}…)`;
            if (id) {
                targetEntityType = 'contact';
                targetEntityId = id;
            }
            break;
        }
        case 'contacts_docs:trash_doc': {
            const rec = queryEntityMeta(db, 'document', id);
            targetLabel = rec ? `document: ${rec.title}` : `document (${id.slice(0, 8)}…)`;
            projectName = rec?.projectName;
            projectId = rec?.projectId;
            if (id) {
                targetEntityType = 'document';
                targetEntityId = id;
            }
            break;
        }
        case 'notes_write:bulk':
        case 'tasks:bulk':
        case 'contacts_docs:bulk_docs': {
            const bulk = args['bulkAction'] as { type?: unknown } | undefined;
            const ids = Array.isArray(args['ids']) ? args['ids'] : [];
            const kind = typeof bulk?.type === 'string' ? bulk.type : 'update';
            const noun = toolName.startsWith('notes_')
                ? 'note'
                : toolName.startsWith('tasks:')
                  ? 'task'
                  : 'document';
            targetLabel = `${kind} · ${ids.length} ${noun}${ids.length === 1 ? '' : 's'}`;
            break;
        }
        case 'ops:delete_tag': {
            const rec = queryEntityMeta(db, 'tag', id);
            targetLabel = rec ? `tag: ${rec.title}` : `tag (${id.slice(0, 8)}…)`;
            break;
        }
        case 'ops:delete_template': {
            const rec = queryEntityMeta(db, 'template', id);
            targetLabel = rec ? `template: ${rec.title}` : `template (${id.slice(0, 8)}…)`;
            break;
        }
        case 'ops:delete_time_entry':
            targetLabel = id ? `time entry (${id.slice(0, 8)}…)` : 'time entry';
            break;
        case 'ops:set_ui_setting': {
            const key = asStr(args['settingKey']);
            targetLabel = key ? `${key} = ${JSON.stringify(args['settingValue'])}` : 'UI setting';
            break;
        }
        case 'ops:ai_clear_semantic':
            targetLabel = 'Local semantic search vector index';
            break;
        case 'ops:ai_clear_summary_cache':
            targetLabel = 'Cached local AI summaries';
            break;
        case 'ops:enqueue_job': {
            const jobKind = asStr(args['jobKind']);
            targetLabel = jobKind ? `job: ${jobKind}` : 'Background job';
            break;
        }
        case 'ops:cancel_job':
            targetLabel = id ? `job (${id.slice(0, 8)}…)` : 'Background job';
            break;
    }

    return {
        actionLabel,
        targetLabel,
        noteTitle,
        projectName,
        targetEntityType,
        targetEntityId,
        noteId,
        projectId,
        reason,
    };
}
