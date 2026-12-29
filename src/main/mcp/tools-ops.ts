import type {
    BulkDocumentAction,
    BulkTaskAction,
    EntityType,
    McpClientRecord,
    ReminderRecord,
    TaskPriority,
    TaskStatus,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import { escapeLikeQuery } from '../../domain/pagination.ts';
import { buildProjectContextPack } from '../services/context-pack.ts';
import { listTrashPage, restoreFromTrash } from '../services/workspace/trash.ts';
import { computeApprovalFingerprint, ENQUEUEABLE_JOBS, SAFE_UI_SETTING_KEYS } from './approvals.ts';
import type { McpRuntimeDeps } from './tools.ts';

export const OPS_READ_ACTIONS = new Set([
    'list_blockers',
    'list_links',
    'list_tags',
    'get_entity_tags',
    'list_reminders',
    'list_dependencies',
    'list_time_entries',
    'list_activity',
    'list_templates',
    'list_jobs',
    'get_project_graph',
    'resolve_summaries',
    'build_context_pack',
    'list_notifications',
    'unread_count',
    'ai_vector_stats',
    'get_ui_settings',
]);

export const TASKS_READ_ACTIONS = new Set(['list', 'get', 'ready', 'get_active_timer', 'relation_summaries']);
export const CONTACTS_DOCS_READ_ACTIONS = new Set([
    'list_contacts',
    'get_contact',
    'list_docs',
    'read_doc_chunk',
]);

export interface McpToolHelpers {
    asStr: (v: unknown) => string | undefined;
    asNum: (v: unknown, fallback: number, min: number, max: number) => number;
    asStrArr: (v: unknown) => string[] | undefined;
    stripUndefined: <T extends Record<string, unknown>>(
        obj: T,
    ) => { [K in keyof T]?: Exclude<T[K], undefined> };
    guardWrite: (projectId?: string | null) => void;
    guardDelete: (projectId?: string | null) => void;
    withIdempotency: (result: unknown, topics?: WorkspaceMutationTopic[]) => unknown;
}

export function executeTasksTool(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    args: Record<string, unknown>,
    h: McpToolHelpers,
): unknown {
    const action = String(args['action']);
    const pid = h.asStr(args['projectId']);
    if (action === 'ready') {
        deps.policy.assertAllowed(client, 'devledger:read', pid);
        const summary = deps.workspace.dashboardSummary();
        return summary.readyTasks.filter((t) => !pid || t.projectId === pid);
    }
    if (action === 'list') {
        deps.policy.assertAllowed(client, 'devledger:read', pid);
        return deps.workspace.listTasksPage({
            projectId: pid,
            status: h.asStr(args['status']) as TaskStatus | undefined,
            query: h.asStr(args['query']),
            limit: h.asNum(args['limit'], 20, 1, 50),
            offset: h.asNum(args['offset'], 0, 0, 100_000),
            includeCompleted: args['includeCompleted'] === true,
            includeArchived: args['includeArchived'] === true,
        });
    }
    if (action === 'get') {
        const t = deps.workspace.getTaskById(h.asStr(args['id']) ?? '');
        if (t) deps.policy.assertAllowed(client, 'devledger:read', t.projectId);
        return t;
    }
    if (action === 'get_active_timer') {
        deps.policy.assertAllowed(client, 'devledger:read');
        return deps.workspace.getActiveTimer();
    }
    if (action === 'relation_summaries') {
        deps.policy.assertAllowed(client, 'devledger:read');
        const ids = (h.asStrArr(args['ids']) ?? []).slice(0, 200);
        return deps.workspace.getTaskRelationSummaries(ids);
    }
    if (action === 'create') {
        if (!pid) throw new Error('projectId is required.');
        h.guardWrite(pid);
        const task = deps.workspace.createTask({
            projectId: pid,
            parentId: h.asStr(args['parentId']) ?? null,
            title: h.asStr(args['title']) ?? '',
            description: h.asStr(args['description']),
            priority: h.asStr(args['priority']) as TaskPriority | undefined,
            dueDate: args['dueDate'] === undefined ? undefined : (h.asStr(args['dueDate']) ?? null),
            dueAt: args['dueAt'] === undefined ? undefined : (h.asStr(args['dueAt']) ?? null),
            estimateMinutes: typeof args['estimateMinutes'] === 'number' ? args['estimateMinutes'] : null,
        });
        return h.withIdempotency(task, ['task']);
    }
    if (action === 'create_from_note') {
        if (!pid) throw new Error('projectId is required.');
        h.guardWrite(pid);
        const res = deps.workspace.createTaskFromNote({
            noteId: h.asStr(args['noteId']) ?? '',
            projectId: pid,
            title: h.asStr(args['title']) ?? '',
            description: h.asStr(args['description']),
            priority: h.asStr(args['priority']) as TaskPriority | undefined,
            dueDate: args['dueDate'] === undefined ? undefined : (h.asStr(args['dueDate']) ?? null),
            sourceBlockId: h.asStr(args['sourceBlockId']),
            sourceSnippet: h.asStr(args['snippet']),
            allowDuplicate: args['allowDuplicate'] === true,
        });
        return h.withIdempotency(res, ['task', 'note']);
    }
    if (action === 'bulk') {
        const bulkAction = args['bulkAction'] as BulkTaskAction | undefined;
        if (!bulkAction || typeof bulkAction !== 'object' || typeof bulkAction.type !== 'string') {
            throw new Error('bulkAction object with type is required.');
        }
        const ids = (h.asStrArr(args['ids']) ?? []).slice(0, 200);
        if (bulkAction.type === 'delete') h.guardDelete();
        else h.guardWrite();
        const res = deps.workspace.bulkTasks(ids, bulkAction);
        return h.withIdempotency(res, bulkAction.type === 'delete' ? ['task', 'trash'] : ['task']);
    }
    const id = h.asStr(args['id']) ?? h.asStr(args['taskId']) ?? '';
    const existing = deps.workspace.getTaskById(id);
    if (!existing) throw new Error('Task not found.');
    if (action === 'trash') {
        h.guardDelete(existing.projectId);
        deps.workspace.removeTask(id);
        return h.withIdempotency({ trashed: true, id, recoverable: true }, ['task', 'trash']);
    }
    h.guardWrite(existing.projectId);
    if (action === 'update') {
        return h.withIdempotency(
            deps.workspace.updateTask(
                id,
                h.stripUndefined({
                    title: h.asStr(args['title']),
                    description: h.asStr(args['description']),
                    status: h.asStr(args['status']) as TaskStatus | undefined,
                    priority: h.asStr(args['priority']) as TaskPriority | undefined,
                    parentId:
                        args['parentId'] === undefined ? undefined : (h.asStr(args['parentId']) ?? null),
                    dueDate: args['dueDate'] === undefined ? undefined : (h.asStr(args['dueDate']) ?? null),
                    dueAt: args['dueAt'] === undefined ? undefined : (h.asStr(args['dueAt']) ?? null),
                    estimateMinutes:
                        typeof args['estimateMinutes'] === 'number' ? args['estimateMinutes'] : undefined,
                }),
            ),
            ['task'],
        );
    }
    if (action === 'start_timer') {
        return h.withIdempotency({ entryId: deps.workspace.startTimer(id) }, ['timer', 'task']);
    }
    if (action === 'stop_timer') {
        return h.withIdempotency({ durationSeconds: deps.workspace.stopTimer(id) }, ['timer', 'task']);
    }
    if (action === 'resolve_timer_recovery') {
        const recoveryAction = h.asStr(args['recoveryAction']) as 'resume' | 'stop' | 'discard' | undefined;
        if (!recoveryAction || !['resume', 'stop', 'discard'].includes(recoveryAction)) {
            throw new Error('recoveryAction must be resume, stop, or discard.');
        }
        deps.workspace.resolveTimerRecovery(id, recoveryAction, h.asStr(args['endedAt']));
        return h.withIdempotency({ resolved: true, taskId: id, action: recoveryAction }, ['timer', 'task']);
    }
    if (action === 'log_time') {
        const mins = h.asNum(args['durationMinutes'], 0, 1, 10_080);
        const end = new Date();
        const start = new Date(end.getTime() - mins * 60_000);
        return h.withIdempotency(
            deps.operations.addManualTimeEntry(
                id,
                start.toISOString(),
                end.toISOString(),
                h.asStr(args['note']) ?? '',
            ),
            ['timer'],
        );
    }
    throw new Error(`Unsupported tasks action: ${action}`);
}

export function executeOpsTool(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    args: Record<string, unknown>,
    h: McpToolHelpers,
): unknown {
    const action = String(args['action']);
    const ops = deps.operations;

    switch (action) {
        case 'list_blockers':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listBlockersPage({
                taskId: h.asStr(args['taskId']),
                includeResolved: args['includeResolved'] === true,
                limit: h.asNum(args['limit'], 20, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'add_blocker':
            h.guardWrite();
            return h.withIdempotency(
                ops.createBlocker(
                    h.asStr(args['taskId']) ?? '',
                    h.asStr(args['reason']) ?? '',
                    h.asStr(args['waitingContactId']) ?? null,
                    h.asStr(args['followUpAt']) ?? null,
                ),
                ['task'],
            );
        case 'resolve_blocker':
            h.guardWrite();
            return h.withIdempotency(
                ops.resolveBlocker(h.asStr(args['id']) ?? '', h.asStr(args['reason']) ?? ''),
                ['task'],
            );
        case 'add_dependency':
            h.guardWrite();
            ops.addDependency(h.asStr(args['taskId']) ?? '', h.asStr(args['dependsOnTaskId']) ?? '');
            return h.withIdempotency({ added: true }, ['task']);
        case 'remove_dependency':
            h.guardWrite();
            ops.removeDependency(h.asStr(args['taskId']) ?? '', h.asStr(args['dependsOnTaskId']) ?? '');
            return h.withIdempotency({ removed: true }, ['task']);
        case 'list_dependencies':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listDependencies(h.asStr(args['taskId']) ?? h.asStr(args['id']) ?? '');
        case 'create_link':
            h.guardWrite();
            return h.withIdempotency(
                ops.createLink(
                    h.asStr(args['sourceType']) as EntityType,
                    h.asStr(args['sourceId']) ?? '',
                    h.asStr(args['targetType']) as EntityType,
                    h.asStr(args['targetId']) ?? '',
                    h.asStr(args['relationship']) ?? 'related',
                ),
                ['link'],
            );
        case 'list_links':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listLinksPage(
                h.asStr(args['sourceType']) as EntityType,
                h.asStr(args['sourceId']) ?? '',
                { limit: h.asNum(args['limit'], 20, 1, 50) },
            );
        case 'remove_link':
            h.guardWrite();
            ops.removeLink(h.asStr(args['id']) ?? '');
            return h.withIdempotency({ removed: true }, ['link']);
        case 'list_tags':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listTagsPage({
                query: h.asStr(args['query']),
                limit: h.asNum(args['limit'], 50, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'create_tag':
            h.guardWrite();
            return h.withIdempotency(
                ops.createTag(h.asStr(args['name']) ?? '', h.asStr(args['color']) ?? 'neutral'),
                ['tag'],
            );
        case 'delete_tag':
            h.guardDelete();
            ops.deleteTag(h.asStr(args['id']) ?? h.asStr(args['tagId']) ?? '');
            return h.withIdempotency({ deleted: true }, ['tag']);
        case 'get_entity_tags':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listEntityTags(
                h.asStr(args['targetType']) as EntityType,
                h.asStr(args['targetId']) ?? '',
            );
        case 'assign_tag':
            h.guardWrite();
            ops.assignTag(
                h.asStr(args['targetType']) as EntityType,
                h.asStr(args['targetId']) ?? '',
                h.asStr(args['tagId']) ?? '',
            );
            return h.withIdempotency({ assigned: true }, ['tag']);
        case 'unassign_tag':
            h.guardWrite();
            ops.unassignTag(
                h.asStr(args['targetType']) as EntityType,
                h.asStr(args['targetId']) ?? '',
                h.asStr(args['tagId']) ?? '',
            );
            return h.withIdempotency({ unassigned: true }, ['tag']);
        case 'list_reminders':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listRemindersPage({
                entityType: h.asStr(args['targetType']) as ReminderRecord['entityType'] | undefined,
                entityId: h.asStr(args['targetId']),
                status: h.asStr(args['status']) as ReminderRecord['status'] | undefined,
                limit: h.asNum(args['limit'], 20, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'create_reminder': {
            h.guardWrite();
            const created = ops.createReminder(
                h.asStr(args['targetType']) as 'task' | 'project' | 'contact' | 'note',
                h.asStr(args['targetId']) ?? '',
                h.asStr(args['dueAt']) ?? '',
                h.asStr(args['message']) ?? '',
            );
            deps.onRemindersChanged?.();
            return h.withIdempotency(created, ['settings']);
        }
        case 'update_reminder': {
            h.guardWrite();
            const reminderAction = h.asStr(args['reminderAction']) as
                'snooze' | 'dismiss' | 'reschedule' | 'cancel' | undefined;
            if (!reminderAction || !['snooze', 'dismiss', 'reschedule', 'cancel'].includes(reminderAction)) {
                throw new Error('reminderAction must be snooze, dismiss, reschedule, or cancel.');
            }
            const snoozeMins = (
                [15, 60, 240, 1440].includes(Number(args['snoozeMinutes']))
                    ? Number(args['snoozeMinutes'])
                    : 60
            ) as 15 | 60 | 240 | 1440;
            const updated = ops.updateReminder(
                h.asStr(args['id']) ?? '',
                reminderAction,
                h.asStr(args['dueAt']),
                snoozeMins,
            );
            deps.onRemindersChanged?.();
            return h.withIdempotency(updated, ['settings']);
        }
        case 'list_time_entries':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listTimeEntriesPage(h.asStr(args['taskId']) ?? h.asStr(args['id']) ?? '', {
                limit: h.asNum(args['limit'], 20, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'update_time_entry':
            h.guardWrite();
            return h.withIdempotency(
                ops.updateTimeEntry(
                    h.asStr(args['id']) ?? '',
                    h.asStr(args['startedAt']) ?? '',
                    h.asStr(args['endedAt']) ?? '',
                    h.asStr(args['note']) ?? '',
                ),
                ['timer'],
            );
        case 'delete_time_entry':
            h.guardDelete();
            ops.deleteTimeEntry(h.asStr(args['id']) ?? '');
            return h.withIdempotency({ deleted: true }, ['timer']);
        case 'list_activity':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listActivityPage({
                query: h.asStr(args['query']),
                limit: h.asNum(args['limit'], 20, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'list_templates':
            deps.policy.assertAllowed(client, 'devledger:read');
            return deps.workspace.listNoteTemplates();
        case 'create_template':
            h.guardWrite();
            return h.withIdempotency(
                deps.workspace.createNoteTemplate({
                    name: h.asStr(args['name']) ?? '',
                    category: h.asStr(args['category']),
                    description: h.asStr(args['description']),
                    contentMarkdown: h.asStr(args['content']) ?? '',
                }),
                ['settings'],
            );
        case 'update_template':
            h.guardWrite();
            return h.withIdempotency(
                deps.workspace.updateNoteTemplate(
                    h.asStr(args['id']) ?? '',
                    h.stripUndefined({
                        name: h.asStr(args['name']),
                        category: h.asStr(args['category']),
                        description: h.asStr(args['description']),
                        contentMarkdown: typeof args['content'] === 'string' ? args['content'] : undefined,
                    }),
                ),
                ['settings'],
            );
        case 'delete_template':
            h.guardDelete();
            deps.workspace.deleteNoteTemplate(h.asStr(args['id']) ?? '');
            return h.withIdempotency({ deleted: true }, ['settings']);
        case 'get_project_graph': {
            const projectId = h.asStr(args['projectId']) ?? h.asStr(args['id']) ?? '';
            deps.policy.assertAllowed(client, 'devledger:read', projectId);
            return ops.getProjectGraph(projectId, h.asNum(args['maxNodes'], 150, 10, 500));
        }
        case 'resolve_summaries': {
            deps.policy.assertAllowed(client, 'devledger:read');
            const refs = Array.isArray(args['refs'])
                ? (args['refs'] as Array<{ type: EntityType; id: string }>).slice(0, 200)
                : [];
            return ops.resolveRecordSummaries(refs);
        }
        case 'build_context_pack': {
            const projectId = h.asStr(args['projectId']) ?? h.asStr(args['id']) ?? '';
            deps.policy.assertAllowed(client, 'devledger:read', projectId);
            const fmt = h.asStr(args['format']);
            const format = fmt === 'agents_md' || fmt === 'chatgpt_prompt' ? fmt : ('markdown' as const);
            return buildProjectContextPack(deps.db, projectId, format);
        }
        case 'list_jobs':
            deps.policy.assertAllowed(client, 'devledger:read');
            return ops.listJobsPage({
                limit: h.asNum(args['limit'], 20, 1, 50),
                offset: h.asNum(args['offset'], 0, 0, 100_000),
            });
        case 'enqueue_job': {
            h.guardWrite();
            const jobKind = h.asStr(args['jobKind']) ?? '';
            if (!ENQUEUEABLE_JOBS.has(jobKind)) {
                throw new Error(`Unsupported jobKind: ${jobKind}`);
            }
            const payload =
                jobKind === 'ai.summarize'
                    ? { query: h.asStr(args['query']) ?? '', projectId: h.asStr(args['projectId']) ?? null }
                    : {};
            const job = ops.enqueueJob(
                jobKind,
                'workspace',
                'local-workspace',
                jobKind === 'ai.summarize' ? 4 : 5,
                undefined,
                payload,
            );
            return h.withIdempotency(job, ['settings']);
        }
        case 'cancel_job': {
            h.guardWrite();
            const jobId = h.asStr(args['id']) ?? '';
            if (deps.jobs) {
                deps.jobs.requestCancel(jobId);
                return h.withIdempotency({ cancelled: true, id: jobId });
            }
            return h.withIdempotency({ status: ops.cancelJob(jobId), id: jobId });
        }
        case 'list_notifications': {
            deps.policy.assertAllowed(client, 'devledger:read');
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            const filter = h.asStr(args['filter']);
            const validFilter =
                filter === 'unread' || filter === 'read' || filter === 'dismissed' ? filter : 'all';
            return deps.notifications.list(validFilter, h.asNum(args['limit'], 30, 1, 100));
        }
        case 'unread_count':
            deps.policy.assertAllowed(client, 'devledger:read');
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            return { unreadCount: deps.notifications.unreadCount() };
        case 'mark_notification_read':
            h.guardWrite();
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            deps.notifications.markRead(h.asStr(args['id']) ?? '');
            return h.withIdempotency({ read: true });
        case 'mark_all_notifications_read':
            h.guardWrite();
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            return h.withIdempotency({ updated: deps.notifications.markAllRead() });
        case 'snooze_notification': {
            h.guardWrite();
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            const snoozeMins = (
                [15, 60, 240, 1440].includes(Number(args['snoozeMinutes']))
                    ? Number(args['snoozeMinutes'])
                    : 60
            ) as 15 | 60 | 240 | 1440;
            deps.notifications.snooze(h.asStr(args['id']) ?? '', snoozeMins);
            deps.onRemindersChanged?.();
            return h.withIdempotency({ snoozed: true, minutes: snoozeMins });
        }
        case 'dismiss_notification':
            h.guardWrite();
            if (!deps.notifications) throw new Error('Notifications service is unavailable.');
            deps.notifications.dismiss(h.asStr(args['id']) ?? '');
            return h.withIdempotency({ dismissed: true });
        case 'ai_vector_stats':
            deps.policy.assertAllowed(client, 'devledger:read');
            if (!deps.ollama) throw new Error('Local AI service is unavailable.');
            return deps.ollama.getSemanticStats();
        case 'ai_clear_semantic':
            h.guardDelete();
            if (!deps.ollama) throw new Error('Local AI service is unavailable.');
            return h.withIdempotency(deps.ollama.clearSemanticIndex(), ['settings']);
        case 'ai_clear_summary_cache':
            h.guardDelete();
            if (!deps.ollama) throw new Error('Local AI service is unavailable.');
            return h.withIdempotency(deps.ollama.clearSummaryCache(), ['settings']);
        case 'get_ui_settings': {
            deps.policy.assertAllowed(client, 'devledger:read');
            const all = deps.workspace.getSettings();
            const safe: Record<string, unknown> = {};
            for (const key of SAFE_UI_SETTING_KEYS) {
                if (key in all) safe[key] = all[key];
            }
            return safe;
        }
        case 'set_ui_setting': {
            h.guardWrite();
            const key = h.asStr(args['settingKey']) ?? '';
            if (!SAFE_UI_SETTING_KEYS.has(key)) {
                throw new Error(
                    `Setting “${key}” cannot be modified via MCP. Allowed UI keys: ${[...SAFE_UI_SETTING_KEYS].join(', ')}.`,
                );
            }
            const value = args['settingValue'];
            if (key === 'theme' && value !== 'light' && value !== 'dark' && value !== 'system') {
                throw new Error('theme must be light, dark, or system.');
            }
            if (
                (key === 'notifications.inApp' || key === 'notifications.webPush') &&
                typeof value !== 'boolean'
            ) {
                throw new Error(`${key} must be a boolean.`);
            }
            deps.workspace.setSetting(key, value);
            return h.withIdempotency({ key, value }, ['settings']);
        }
        default:
            throw new Error(`Unsupported ops action: ${action}`);
    }
}

export function executeContactsDocsTool(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    args: Record<string, unknown>,
    h: McpToolHelpers,
): unknown {
    const action = String(args['action']);
    if (action === 'list_contacts') {
        deps.policy.assertAllowed(client, 'devledger:read');
        return deps.workspace.listContactsPage({
            projectId: args['projectId'] === null ? null : h.asStr(args['projectId']),
            query: h.asStr(args['query']),
            limit: h.asNum(args['limit'], 20, 1, 50),
            offset: h.asNum(args['offset'], 0, 0, 100_000),
        });
    }
    if (action === 'get_contact') {
        deps.policy.assertAllowed(client, 'devledger:read');
        return deps.workspace.getContactById(h.asStr(args['id']) ?? '');
    }
    if (action === 'create_contact') {
        h.guardWrite(h.asStr(args['projectId']));
        return h.withIdempotency(
            deps.workspace.createContact({
                name: h.asStr(args['name']) ?? '',
                role: h.asStr(args['role']),
                company: h.asStr(args['company']),
                email: h.asStr(args['email']),
                notes: h.asStr(args['notes']),
                projectId: h.asStr(args['projectId']) ?? null,
            }),
            ['contact'],
        );
    }
    if (action === 'update_contact') {
        h.guardWrite();
        return h.withIdempotency(
            deps.workspace.updateContact(
                h.asStr(args['id']) ?? '',
                h.stripUndefined({
                    name: h.asStr(args['name']),
                    role: h.asStr(args['role']),
                    company: h.asStr(args['company']),
                    email: h.asStr(args['email']),
                    notes: h.asStr(args['notes']),
                }),
            ),
            ['contact'],
        );
    }
    if (action === 'trash_contact') {
        h.guardDelete();
        deps.workspace.removeContact(h.asStr(args['id']) ?? '');
        return h.withIdempotency({ trashed: true, recoverable: true }, ['contact', 'trash']);
    }
    if (action === 'list_docs') {
        const pid = h.asStr(args['projectId']) ?? null;
        deps.policy.assertAllowed(client, 'devledger:read', pid ?? undefined);
        const q = h.asStr(args['query'])?.toLowerCase() ?? null;
        const like = q ? `%${escapeLikeQuery(q)}%` : null;
        return deps.db
            .prepare(
                `SELECT id, project_id, title, original_name, extension, status, size_bytes, created_at
                 FROM documents WHERE deleted_at IS NULL AND is_encrypted = 0
                   AND (? IS NULL OR project_id = ?)
                   AND (? IS NULL OR lower(title) LIKE ? ESCAPE '\\' OR lower(original_name) LIKE ? ESCAPE '\\')
                 ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
            )
            .all(
                pid,
                pid,
                like,
                like,
                like,
                h.asNum(args['limit'], 20, 1, 50),
                h.asNum(args['offset'], 0, 0, 100_000),
            );
    }
    if (action === 'trash_doc') {
        h.guardDelete();
        if (!deps.documents) throw new Error('Document storage service is unavailable.');
        deps.documents.softDeleteDocument(h.asStr(args['id']) ?? '');
        return h.withIdempotency({ trashed: true, recoverable: true }, ['document', 'trash']);
    }
    if (action === 'bulk_docs') {
        if (!deps.documents) throw new Error('Document storage service is unavailable.');
        const bulkAction = args['bulkAction'] as BulkDocumentAction | undefined;
        if (!bulkAction || typeof bulkAction !== 'object' || typeof bulkAction.type !== 'string') {
            throw new Error('bulkAction object with type is required.');
        }
        const ids = (h.asStrArr(args['ids']) ?? []).slice(0, 200);
        if (bulkAction.type === 'delete') h.guardDelete();
        else h.guardWrite();
        const res = deps.documents.bulkDocuments(ids, bulkAction);
        return h.withIdempotency(res, bulkAction.type === 'delete' ? ['document', 'trash'] : ['document']);
    }
    if (action === 'read_doc_chunk') {
        deps.policy.assertAllowed(client, 'devledger:read');
        const offset = h.asNum(args['offset'], 0, 0, 10_000_000);
        const maxChars = h.asNum(args['maxChars'], 8_000, 500, 16_000);
        const doc = deps.db
            .prepare(
                `SELECT id, project_id, title, length(extracted_text) AS total_length,
                        substr(extracted_text, ?, ?) AS text_slice, is_encrypted
                 FROM documents WHERE id = ? AND deleted_at IS NULL`,
            )
            .get(offset + 1, maxChars, h.asStr(args['id']) ?? '') as
            | {
                  id: string;
                  project_id: string | null;
                  title: string;
                  total_length: number;
                  text_slice: string;
                  is_encrypted: number;
              }
            | undefined;
        if (!doc) throw new Error('Document not found.');
        if (doc.is_encrypted) throw new Error('Document is Vault-encrypted and inaccessible via MCP.');
        deps.policy.assertAllowed(client, 'devledger:read', doc.project_id);
        const totalLength = Number(doc.total_length ?? 0);
        return {
            id: doc.id,
            title: doc.title,
            offset,
            totalLength,
            text: String(doc.text_slice ?? ''),
            nextOffset: offset + maxChars < totalLength ? offset + maxChars : null,
        };
    }
    throw new Error(`Unsupported contacts_docs action: ${action}`);
}

export function executeTrashTool(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    args: Record<string, unknown>,
    h: McpToolHelpers,
): unknown {
    const action = String(args['action']);
    if (action === 'list') {
        deps.policy.assertAllowed(client, 'devledger:read');
        return listTrashPage(deps.db, {
            entityType: h.asStr(args['entityType']) as EntityType | undefined,
            query: h.asStr(args['query']),
            limit: h.asNum(args['limit'], 20, 1, 50),
            offset: h.asNum(args['offset'], 0, 0, 100_000),
        });
    }
    if (action === 'restore') {
        h.guardWrite();
        restoreFromTrash(
            deps.db,
            h.asStr(args['entityType']) as EntityType,
            h.asStr(args['entityId']) ?? '',
            h.asStr(args['targetProjectId']) ?? null,
        );
        return h.withIdempotency({ restored: true }, ['trash', 'note', 'task', 'project', 'contact']);
    }
    if (action === 'request_purge') {
        const entityType = h.asStr(args['entityType']) as EntityType;
        const entityId = h.asStr(args['entityId']) ?? '';
        const fingerprint = computeApprovalFingerprint('trash:purge', { entityType, entityId });
        const existing = deps.policy.findApprovalByFingerprint(client.id, 'trash:purge', fingerprint);
        if (existing?.status === 'pending') {
            return {
                status: 'approval_required',
                approvalId: existing.id,
                deduplicated: true,
                message: 'Permanent deletion approval is already pending in DevLedger → Settings → MCP.',
            };
        }
        if (existing?.status === 'denied') {
            deps.policy.notifyDeniedRetry(existing.id);
            return {
                status: 'denied',
                approvalId: existing.id,
                message: 'This permanent deletion request was denied by the user and will not execute.',
            };
        }
        if (existing?.status === 'approved') {
            return {
                status: 'already_approved_and_executed',
                approvalId: existing.id,
                message: 'This permanent deletion request was already approved and executed.',
            };
        }
        const approval = deps.policy.createApprovalRequest(
            client.id,
            'trash:purge',
            `Permanently purge ${entityType} ${entityId} from Trash`,
            { entityType, entityId, fingerprint },
        );
        return {
            status: 'approval_required',
            approvalId: approval.id,
            message: 'Permanent deletion always requires human approval in DevLedger → Settings → MCP.',
        };
    }
    if (action === 'request_empty') {
        const fingerprint = computeApprovalFingerprint('trash:empty', {});
        const existing = deps.policy.findApprovalByFingerprint(client.id, 'trash:empty', fingerprint);
        if (existing?.status === 'pending') {
            return {
                status: 'approval_required',
                approvalId: existing.id,
                deduplicated: true,
                message: 'Empty Trash approval is already pending in DevLedger → Settings → MCP.',
            };
        }
        if (existing?.status === 'denied') {
            deps.policy.notifyDeniedRetry(existing.id);
            return {
                status: 'denied',
                approvalId: existing.id,
                message: 'Emptying Trash was denied by the user and will not execute.',
            };
        }
        if (existing?.status === 'approved') {
            return {
                status: 'already_approved_and_executed',
                approvalId: existing.id,
                message: 'Emptying Trash was already approved and executed.',
            };
        }
        const approval = deps.policy.createApprovalRequest(
            client.id,
            'trash:empty',
            'Permanently empty all items in Trash',
            { fingerprint },
        );
        return {
            status: 'approval_required',
            approvalId: approval.id,
            message: 'Emptying Trash permanently requires human approval in DevLedger → Settings → MCP.',
        };
    }
    throw new Error(`Unsupported trash action: ${action}`);
}
