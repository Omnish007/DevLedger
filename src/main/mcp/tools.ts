import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
    ActorContext,
    AutoCaptureInput,
    EntityType,
    McpClientRecord,
    NoteLifecycleStatus,
    TaskPriority,
    TaskStatus,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import { extractNoteOutline, extractNoteSection, type TimeWindowPreset } from '../../domain/search-text.ts';
import { envToExample, scanForPlaintextSecrets } from '../../domain/secret-scanner.ts';
import { WorkspaceService } from '../services/workspace.ts';
import { WorkspaceOperationsService } from '../services/operations.ts';
import { executeAutoCapture } from '../services/workspace/auto-capture.ts';
import { getWorkDigest, getWorkspacePulse, resolveProjectHint } from '../services/workspace/digests.ts';
import {
    createNoteFolder,
    deleteNoteFolder,
    ensureDefaultProjectFolders,
    getFolderBreadcrumbPath,
    listNoteFolders,
    moveNoteFolder,
    renameNoteFolder,
} from '../services/workspace/note-folders.ts';
import { restoreFromTrash, listTrashPage } from '../services/workspace/trash.ts';
import type { McpPolicyService } from './policy.ts';

import { COMPACT_MCP_TOOLS, type McpToolDefinition } from './tool-schemas.ts';
export { COMPACT_MCP_TOOLS, type McpToolDefinition };

export interface McpRuntimeDeps {
    db: Database.Database;
    workspace: WorkspaceService;
    operations: WorkspaceOperationsService;
    policy: McpPolicyService;
    onMutated?: ((topics: WorkspaceMutationTopic[]) => void) | undefined;
}

const DEFAULT_MAX_CHARS = 12_000;

export function computeToolSchemaHash(tools: readonly McpToolDefinition[] = COMPACT_MCP_TOOLS): string {
    return createHash('sha256').update(JSON.stringify(tools)).digest('hex').slice(0, 16);
}

function asStr(v: unknown): string | undefined {
    return typeof v === 'string' && v.trim() ? v : undefined;
}
function asNum(v: unknown, fallback: number, min: number, max: number): number {
    return typeof v === 'number' && Number.isFinite(v)
        ? Math.min(Math.max(Math.trunc(v), min), max)
        : fallback;
}
function asStrArr(v: unknown): string[] | undefined {
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
}
function stripUndefined<T extends Record<string, unknown>>(
    obj: T,
): { [K in keyof T]?: Exclude<T[K], undefined> } {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v !== undefined) out[k] = v;
    }
    return out as { [K in keyof T]?: Exclude<T[K], undefined> };
}

export function executeMcpTool(
    deps: McpRuntimeDeps,
    client: McpClientRecord,
    toolName: string,
    args: Record<string, unknown>,
    requestId: string,
): unknown {
    const actor: ActorContext = { type: 'mcp', client: client.name, requestId };
    const scopeOpts = {
        cloudMcpOnly: client.transport === 'http',
        allowedProjectIds: client.projectIds,
    };
    const idempotencyKey = asStr(args['idempotencyKey']);
    const isMutating =
        toolName === 'notes_write' ||
        toolName === 'auto_capture' ||
        (toolName === 'projects' && args['action'] !== 'list' && args['action'] !== 'get') ||
        (toolName === 'folders' && args['action'] !== 'list') ||
        (toolName === 'tasks' && !['list', 'get', 'ready'].includes(String(args['action']))) ||
        (toolName === 'ops' &&
            ![
                'list_blockers',
                'list_links',
                'list_tags',
                'list_reminders',
                'list_activity',
                'list_templates',
            ].includes(String(args['action']))) ||
        (toolName === 'contacts_docs' &&
            !['list_contacts', 'list_docs', 'read_doc_chunk'].includes(String(args['action']))) ||
        (toolName === 'trash' && args['action'] !== 'list');

    if (idempotencyKey && isMutating) {
        const cached = deps.policy.getIdempotentResponse(client.id, idempotencyKey);
        if (cached !== undefined) return cached;
    }

    const withIdempotency = (result: unknown, topics?: WorkspaceMutationTopic[]): unknown => {
        if (idempotencyKey && isMutating) {
            deps.policy.storeIdempotentResponse(client.id, idempotencyKey, result);
        }
        if (topics?.length) deps.onMutated?.(topics);
        return result;
    };

    const guardWrite = (projectId?: string | null) => {
        deps.policy.assertAllowed(client, 'devledger:write', projectId);
        deps.policy.assertWriteRateLimit(client.id);
    };
    const guardDelete = (projectId?: string | null) => {
        deps.policy.assertAllowed(client, 'devledger:delete', projectId);
        deps.policy.assertWriteRateLimit(client.id);
    };

    switch (toolName) {
        case 'workspace_pulse': {
            deps.policy.assertAllowed(client, 'devledger:read');
            return getWorkspacePulse(deps.db, { ...scopeOpts, timeZone: asStr(args['timeZone']) });
        }
        case 'work_digest': {
            deps.policy.assertAllowed(client, 'devledger:read');
            let projectId: string | null = null;
            const projHint = asStr(args['project']);
            if (projHint) {
                const resolved = resolveProjectHint(deps.db, projHint, scopeOpts);
                if (!resolved.ok) return resolved;
                projectId = resolved.project.id;
            }
            const fromDate = asStr(args['from']);
            const windowArg = fromDate
                ? { from: fromDate, to: asStr(args['to']) }
                : ((asStr(args['window']) as TimeWindowPreset | undefined) ?? 'last_7_days');
            return getWorkDigest(deps.db, {
                projectId,
                window: windowArg,
                timeZone: asStr(args['timeZone']),
            });
        }
        case 'search': {
            deps.policy.assertAllowed(client, 'devledger:read');
            const query = asStr(args['query']) ?? '';
            if (!query) throw new Error('query is required.');
            let projectId: string | null = null;
            const projHint = asStr(args['project']);
            if (projHint) {
                const resolved = resolveProjectHint(deps.db, projHint, scopeOpts);
                if (!resolved.ok) return resolved;
                projectId = resolved.project.id;
            }
            const offset = args['cursor'] ? Number(args['cursor']) || 0 : 0;
            return deps.workspace.searchV2(
                {
                    query,
                    queries: asStrArr(args['queries']),
                    projectId,
                    types: asStrArr(args['types']) as EntityType[] | undefined,
                    limit: asNum(args['limit'], 15, 1, 50),
                    includeArchived: args['includeArchived'] === true,
                    timeZone: asStr(args['timeZone']),
                },
                { ...scopeOpts, offset },
            );
        }
        case 'projects': {
            const action = String(args['action']);
            if (action === 'list') {
                deps.policy.assertAllowed(client, 'devledger:read');
                const page = deps.workspace.listProjectsPage({
                    limit: 50,
                    includeArchived: args['includeArchived'] === true,
                });
                return page.items.filter((p) => {
                    if (client.transport === 'http' && p.cloudMcpAllowed === false) return false;
                    if (client.projectIds && !client.projectIds.includes(p.id)) return false;
                    return true;
                });
            }
            if (action === 'get') {
                const id = asStr(args['id']) ?? '';
                deps.policy.assertAllowed(client, 'devledger:read', id);
                return deps.workspace.getProjectById(id);
            }
            if (action === 'create') {
                guardWrite();
                const proj = deps.workspace.createProject({
                    name: asStr(args['name']) ?? '',
                    description: asStr(args['description']),
                    type: (asStr(args['type']) as 'greenfield' | 'ongoing') ?? 'ongoing',
                    slug: asStr(args['slug']),
                    aliases: asStrArr(args['aliases']),
                    repoPath: asStr(args['repoPath']),
                });
                return withIdempotency(proj, ['project']);
            }
            const id = asStr(args['id']) ?? '';
            guardWrite(id);
            if (action === 'update') {
                return withIdempotency(
                    deps.workspace.updateProject(id, {
                        name: asStr(args['name']),
                        description: asStr(args['description']),
                        status: asStr(args['status']) as
                            'active' | 'on_hold' | 'completed' | 'archived' | undefined,
                        slug: asStr(args['slug']),
                        aliases: asStrArr(args['aliases']),
                        repoPath: asStr(args['repoPath']),
                    }),
                    ['project'],
                );
            }
            if (action === 'archive') {
                deps.workspace.archiveProject(id);
                return withIdempotency({ archived: true, id }, ['project']);
            }
            if (action === 'restore') {
                return withIdempotency(deps.workspace.restoreProject(id), ['project']);
            }
            if (action === 'setup_folders') {
                return withIdempotency(ensureDefaultProjectFolders(deps.db, id), ['note']);
            }
            throw new Error(`Unsupported projects action: ${action}`);
        }
        case 'folders': {
            const action = String(args['action']);
            const projId = args['projectId'] === null ? null : asStr(args['projectId']);
            if (action === 'list') {
                deps.policy.assertAllowed(client, 'devledger:read', projId ?? undefined);
                return listNoteFolders(deps.db, projId);
            }
            if (action === 'create') {
                guardWrite(projId ?? undefined);
                return withIdempotency(
                    createNoteFolder(deps.db, {
                        projectId: projId ?? null,
                        parentId: asStr(args['parentId']) ?? null,
                        name: asStr(args['name']) ?? '',
                    }),
                    ['note'],
                );
            }
            const id = asStr(args['id']) ?? '';
            if (action === 'rename') {
                guardWrite(projId ?? undefined);
                return withIdempotency(renameNoteFolder(deps.db, id, asStr(args['name']) ?? ''), ['note']);
            }
            if (action === 'move') {
                guardWrite(projId ?? undefined);
                return withIdempotency(
                    moveNoteFolder(deps.db, id, {
                        projectId: args['projectId'] === undefined ? undefined : (projId ?? null),
                        parentId:
                            args['parentId'] === undefined ? undefined : (asStr(args['parentId']) ?? null),
                    }),
                    ['note'],
                );
            }
            if (action === 'delete') {
                guardDelete(projId ?? undefined);
                const mode = asStr(args['mode']) === 'trash_notes' ? 'trash_notes' : 'reparent_notes';
                return withIdempotency(deleteNoteFolder(deps.db, id, mode), ['note', 'trash']);
            }
            throw new Error(`Unsupported folders action: ${action}`);
        }
        case 'notes_read': {
            const action = String(args['action']);
            if (action === 'list_handles') {
                const pid = args['projectId'] === null ? null : asStr(args['projectId']);
                deps.policy.assertAllowed(client, 'devledger:read', pid ?? undefined);
                const page = deps.workspace.listNotesPage({
                    projectId: pid,
                    limit: asNum(args['limit'], 15, 1, 50),
                    offset: asNum(args['offset'], 0, 0, 100_000),
                    includeArchived: args['includeArchived'] === true,
                    includeLocked: false,
                });
                const folderPathCache = new Map<string, string | null>();
                const getFolderPath = (folderId: string | null): string | null => {
                    if (!folderId) return null;
                    if (folderPathCache.has(folderId)) return folderPathCache.get(folderId) ?? null;
                    const resolved = getFolderBreadcrumbPath(deps.db, folderId);
                    folderPathCache.set(folderId, resolved);
                    return resolved;
                };
                return {
                    total: page.total,
                    hasMore: page.hasMore,
                    items: page.items.map((n) => ({
                        id: n.id,
                        projectId: n.projectId,
                        folderPath: getFolderPath(n.folderId ?? null),
                        title: n.title,
                        summary: n.aiSummary || undefined,
                        lifecycleStatus: n.lifecycleStatus,
                        supersededById: n.supersededById,
                        isPinned: n.isPinned,
                        metaStale: n.metaStale,
                        updatedAt: n.updatedAt,
                    })),
                };
            }
            const id = asStr(args['id']) ?? '';
            const note = deps.workspace.getNoteById(id);
            if (note.locked) throw new Error('Note is Vault-locked and inaccessible.');
            deps.policy.assertAllowed(client, 'devledger:read', note.projectId);
            if (action === 'get_outline') {
                return {
                    id: note.id,
                    title: note.title,
                    contentVersion: note.contentVersion,
                    outline: extractNoteOutline(note.content),
                };
            }
            if (action === 'get_section') {
                const heading = asStr(args['heading']) ?? '';
                return extractNoteSection(
                    note.content,
                    heading,
                    asNum(args['maxChars'], DEFAULT_MAX_CHARS, 500, 24_000),
                );
            }
            if (action === 'list_versions') {
                return deps.workspace.listNoteVersions(id, asNum(args['limit'], 15, 1, 50));
            }
            const maxChars = asNum(args['maxChars'], DEFAULT_MAX_CHARS, 500, 24_000);
            const truncated = note.content.length > maxChars;
            return {
                ...note,
                folderPath: getFolderBreadcrumbPath(deps.db, note.folderId ?? null),
                content: truncated
                    ? `${note.content.slice(0, maxChars)}\n… [truncated — use get_outline/get_section]`
                    : note.content,
                truncated,
                ...(truncated ? { outline: extractNoteOutline(note.content) } : {}),
            };
        }
        case 'notes_write': {
            const action = String(args['action']);
            if (action === 'create') {
                const pid = args['projectId'] === null ? null : asStr(args['projectId']);
                guardWrite(pid ?? undefined);
                const content = typeof args['content'] === 'string' ? args['content'] : '';
                const leaks = scanForPlaintextSecrets(`${asStr(args['title']) ?? ''}\n${content}`);
                if (leaks.length > 0) {
                    throw new Error(`Blocked plaintext secret (${leaks.map((l) => l.label).join(', ')}).`);
                }
                const note = deps.workspace.createNote(
                    {
                        projectId: pid ?? null,
                        folderId: asStr(args['folderId']) ?? null,
                        title: asStr(args['title']) ?? 'Untitled note',
                        content,
                        isPinned: args['pinned'] === true,
                        aiSummary: asStr(args['summary']),
                        aiKeyFacts: asStrArr(args['keyFacts']),
                        aiSearchTerms: asStrArr(args['searchTerms']),
                        lifecycleStatus: asStr(args['lifecycleStatus']) as NoteLifecycleStatus | undefined,
                        supersededById: asStr(args['supersededById']) ?? null,
                    },
                    actor,
                );
                return withIdempotency(note, ['note']);
            }
            const id = asStr(args['id']) ?? '';
            const existing = deps.workspace.getNoteById(id);
            if (existing.locked) throw new Error('Note is Vault-locked and cannot be modified via MCP.');
            if (action === 'trash') {
                guardDelete(existing.projectId);
                deps.workspace.removeNote(id, actor);
                return withIdempotency({ trashed: true, id, recoverable: true }, ['note', 'trash']);
            }
            guardWrite(existing.projectId);
            if (action === 'update') {
                if (typeof args['content'] === 'string') {
                    const leaks = scanForPlaintextSecrets(args['content']);
                    if (leaks.length > 0) {
                        throw new Error(
                            `Blocked plaintext secret (${leaks.map((l) => l.label).join(', ')}).`,
                        );
                    }
                }
                const note = deps.workspace.updateNote(
                    id,
                    stripUndefined({
                        projectId:
                            args['projectId'] === undefined ? undefined : (asStr(args['projectId']) ?? null),
                        folderId:
                            args['folderId'] === undefined ? undefined : (asStr(args['folderId']) ?? null),
                        title: asStr(args['title']),
                        content: typeof args['content'] === 'string' ? args['content'] : undefined,
                        expectedVersion:
                            typeof args['expectedVersion'] === 'number' ? args['expectedVersion'] : undefined,
                        aiSummary: asStr(args['summary']),
                        aiKeyFacts: asStrArr(args['keyFacts']),
                        aiSearchTerms: asStrArr(args['searchTerms']),
                        lifecycleStatus: asStr(args['lifecycleStatus']) as NoteLifecycleStatus | undefined,
                        supersededById:
                            args['supersededById'] === undefined
                                ? undefined
                                : (asStr(args['supersededById']) ?? null),
                        explicitlyRemovedSecretIds: asStrArr(args['explicitlyRemovedSecretIds']),
                    }),
                    actor,
                );
                return withIdempotency(note, ['note']);
            }
            if (action === 'move') {
                const targetProj =
                    args['projectId'] === undefined ? undefined : (asStr(args['projectId']) ?? null);
                if (targetProj) guardWrite(targetProj);
                return withIdempotency(
                    deps.workspace.moveNote(
                        id,
                        {
                            projectId: targetProj,
                            folderId:
                                args['folderId'] === undefined
                                    ? undefined
                                    : (asStr(args['folderId']) ?? null),
                        },
                        actor,
                    ),
                    ['note'],
                );
            }
            if (action === 'pin') {
                return withIdempotency(deps.workspace.pinNote(id, args['pinned'] !== false, actor), ['note']);
            }
            if (action === 'restore_version') {
                const version = asNum(args['version'], 1, 1, 100_000);
                return withIdempotency(deps.workspace.restoreNoteVersion(id, version, actor), ['note']);
            }
            if (action === 'set_memory_card') {
                return withIdempotency(
                    deps.workspace.setNoteMemoryCard(
                        id,
                        {
                            summary: asStr(args['summary']) ?? '',
                            keyFacts: asStrArr(args['keyFacts']) ?? [],
                            searchTerms: asStrArr(args['searchTerms']) ?? [],
                            lifecycleStatus:
                                (asStr(args['lifecycleStatus']) as NoteLifecycleStatus | undefined) ??
                                existing.lifecycleStatus ??
                                'active',
                            supersededById: asStr(args['supersededById']) ?? null,
                        },
                        actor,
                    ),
                    ['note'],
                );
            }
            throw new Error(`Unsupported notes_write action: ${action}`);
        }
        case 'tasks': {
            const action = String(args['action']);
            const pid = asStr(args['projectId']);
            if (action === 'ready') {
                deps.policy.assertAllowed(client, 'devledger:read', pid);
                const summary = deps.workspace.dashboardSummary();
                return summary.readyTasks.filter((t) => !pid || t.projectId === pid);
            }
            if (action === 'list') {
                deps.policy.assertAllowed(client, 'devledger:read', pid);
                return deps.workspace.listTasksPage({
                    projectId: pid,
                    limit: asNum(args['limit'], 20, 1, 50),
                    includeCompleted: args['includeCompleted'] === true,
                });
            }
            if (action === 'get') {
                const t = deps.workspace.getTaskById(asStr(args['id']) ?? '');
                if (t) deps.policy.assertAllowed(client, 'devledger:read', t.projectId);
                return t;
            }
            if (action === 'create') {
                if (!pid) throw new Error('projectId is required.');
                guardWrite(pid);
                const task = deps.workspace.createTask({
                    projectId: pid,
                    parentId: asStr(args['parentId']) ?? null,
                    title: asStr(args['title']) ?? '',
                    description: asStr(args['description']),
                    priority: asStr(args['priority']) as TaskPriority | undefined,
                    dueDate: args['dueDate'] === undefined ? undefined : (asStr(args['dueDate']) ?? null),
                    estimateMinutes:
                        typeof args['estimateMinutes'] === 'number' ? args['estimateMinutes'] : null,
                });
                return withIdempotency(task, ['task']);
            }
            const id = asStr(args['id']) ?? '';
            const existing = deps.workspace.getTaskById(id);
            if (!existing) throw new Error('Task not found.');
            if (action === 'trash') {
                guardDelete(existing.projectId);
                deps.workspace.removeTask(id);
                return withIdempotency({ trashed: true, id, recoverable: true }, ['task', 'trash']);
            }
            guardWrite(existing.projectId);
            if (action === 'update') {
                return withIdempotency(
                    deps.workspace.updateTask(
                        id,
                        stripUndefined({
                            title: asStr(args['title']),
                            description: asStr(args['description']),
                            status: asStr(args['status']) as TaskStatus | undefined,
                            priority: asStr(args['priority']) as TaskPriority | undefined,
                            dueDate:
                                args['dueDate'] === undefined ? undefined : (asStr(args['dueDate']) ?? null),
                            estimateMinutes:
                                typeof args['estimateMinutes'] === 'number'
                                    ? args['estimateMinutes']
                                    : undefined,
                        }),
                    ),
                    ['task'],
                );
            }
            if (action === 'start_timer') {
                return withIdempotency({ entryId: deps.workspace.startTimer(id) }, ['timer']);
            }
            if (action === 'stop_timer') {
                return withIdempotency({ durationSeconds: deps.workspace.stopTimer(id) }, ['timer']);
            }
            if (action === 'log_time') {
                const mins = asNum(args['durationMinutes'], 0, 1, 10_080);
                const end = new Date();
                const start = new Date(end.getTime() - mins * 60_000);
                return withIdempotency(
                    deps.operations.addManualTimeEntry(
                        id,
                        start.toISOString(),
                        end.toISOString(),
                        asStr(args['note']) ?? '',
                    ),
                    ['timer'],
                );
            }
            throw new Error(`Unsupported tasks action: ${action}`);
        }
        case 'ops': {
            const action = String(args['action']);
            const ops = deps.operations;
            if (action === 'list_blockers') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return ops.listBlockersPage({
                    taskId: asStr(args['taskId']),
                    limit: asNum(args['limit'], 20, 1, 50),
                });
            }
            if (action === 'add_blocker') {
                guardWrite();
                return withIdempotency(
                    ops.createBlocker(
                        asStr(args['taskId']) ?? '',
                        asStr(args['reason']) ?? '',
                        asStr(args['waitingContactId']) ?? null,
                        asStr(args['followUpAt']) ?? null,
                    ),
                    ['task'],
                );
            }
            if (action === 'resolve_blocker') {
                guardWrite();
                return withIdempotency(
                    ops.resolveBlocker(asStr(args['id']) ?? '', asStr(args['reason']) ?? ''),
                    ['task'],
                );
            }
            if (action === 'add_dependency') {
                guardWrite();
                ops.addDependency(asStr(args['taskId']) ?? '', asStr(args['dependsOnTaskId']) ?? '');
                return withIdempotency({ added: true }, ['task']);
            }
            if (action === 'remove_dependency') {
                guardWrite();
                ops.removeDependency(asStr(args['taskId']) ?? '', asStr(args['dependsOnTaskId']) ?? '');
                return withIdempotency({ removed: true }, ['task']);
            }
            if (action === 'create_link') {
                guardWrite();
                return withIdempotency(
                    ops.createLink(
                        asStr(args['sourceType']) as EntityType,
                        asStr(args['sourceId']) ?? '',
                        asStr(args['targetType']) as EntityType,
                        asStr(args['targetId']) ?? '',
                        asStr(args['relationship']) ?? 'related',
                    ),
                    ['link'],
                );
            }
            if (action === 'list_links') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return ops.listLinksPage(
                    asStr(args['sourceType']) as EntityType,
                    asStr(args['sourceId']) ?? '',
                    { limit: asNum(args['limit'], 20, 1, 50) },
                );
            }
            if (action === 'remove_link') {
                guardWrite();
                ops.removeLink(asStr(args['id']) ?? '');
                return withIdempotency({ removed: true }, ['link']);
            }
            if (action === 'list_tags') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return ops.listTagsPage({ limit: asNum(args['limit'], 50, 1, 50) });
            }
            if (action === 'create_tag') {
                guardWrite();
                return withIdempotency(
                    ops.createTag(asStr(args['name']) ?? '', asStr(args['color']) ?? 'neutral'),
                    ['tag'],
                );
            }
            if (action === 'assign_tag') {
                guardWrite();
                ops.assignTag(
                    asStr(args['targetType']) as EntityType,
                    asStr(args['targetId']) ?? '',
                    asStr(args['tagId']) ?? '',
                );
                return withIdempotency({ assigned: true }, ['tag']);
            }
            if (action === 'unassign_tag') {
                guardWrite();
                ops.unassignTag(
                    asStr(args['targetType']) as EntityType,
                    asStr(args['targetId']) ?? '',
                    asStr(args['tagId']) ?? '',
                );
                return withIdempotency({ unassigned: true }, ['tag']);
            }
            if (action === 'list_reminders') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return ops.listRemindersPage({ limit: asNum(args['limit'], 20, 1, 50) });
            }
            if (action === 'create_reminder') {
                guardWrite();
                return withIdempotency(
                    ops.createReminder(
                        asStr(args['targetType']) as 'task' | 'project' | 'contact' | 'note',
                        asStr(args['targetId']) ?? '',
                        asStr(args['dueAt']) ?? '',
                        asStr(args['message']) ?? '',
                    ),
                    ['settings'],
                );
            }
            if (action === 'list_activity') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return ops.listActivityPage({ limit: asNum(args['limit'], 20, 1, 50) });
            }
            if (action === 'list_templates') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return deps.workspace.listNoteTemplates();
            }
            throw new Error(`Unsupported ops action: ${action}`);
        }
        case 'contacts_docs': {
            const action = String(args['action']);
            if (action === 'list_contacts') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return deps.workspace.listContactsPage({
                    projectId: args['projectId'] === null ? null : asStr(args['projectId']),
                    limit: asNum(args['limit'], 20, 1, 50),
                });
            }
            if (action === 'create_contact') {
                guardWrite(asStr(args['projectId']));
                return withIdempotency(
                    deps.workspace.createContact({
                        name: asStr(args['name']) ?? '',
                        role: asStr(args['role']),
                        company: asStr(args['company']),
                        email: asStr(args['email']),
                        notes: asStr(args['notes']),
                        projectId: asStr(args['projectId']) ?? null,
                    }),
                    ['contact'],
                );
            }
            if (action === 'update_contact') {
                guardWrite();
                return withIdempotency(
                    deps.workspace.updateContact(
                        asStr(args['id']) ?? '',
                        stripUndefined({
                            name: asStr(args['name']),
                            role: asStr(args['role']),
                            company: asStr(args['company']),
                            email: asStr(args['email']),
                            notes: asStr(args['notes']),
                        }),
                    ),
                    ['contact'],
                );
            }
            if (action === 'trash_contact') {
                guardDelete();
                deps.workspace.removeContact(asStr(args['id']) ?? '');
                return withIdempotency({ trashed: true, recoverable: true }, ['contact', 'trash']);
            }
            if (action === 'list_docs') {
                deps.policy.assertAllowed(client, 'devledger:read', asStr(args['projectId']));
                const rows = deps.db
                    .prepare(
                        `SELECT id, project_id, title, original_name, extension, status, size_bytes, created_at
                         FROM documents WHERE deleted_at IS NULL AND is_encrypted = 0
                           AND (? IS NULL OR project_id = ?)
                         ORDER BY updated_at DESC LIMIT ?`,
                    )
                    .all(
                        asStr(args['projectId']) ?? null,
                        asStr(args['projectId']) ?? null,
                        asNum(args['limit'], 20, 1, 50),
                    );
                return rows;
            }
            if (action === 'read_doc_chunk') {
                deps.policy.assertAllowed(client, 'devledger:read');
                const offset = asNum(args['offset'], 0, 0, 10_000_000);
                const maxChars = asNum(args['maxChars'], 8_000, 500, 16_000);
                const doc = deps.db
                    .prepare(
                        `SELECT id, project_id, title, length(extracted_text) AS total_length,
                                substr(extracted_text, ?, ?) AS text_slice, is_encrypted
                         FROM documents WHERE id = ? AND deleted_at IS NULL`,
                    )
                    .get(offset + 1, maxChars, asStr(args['id']) ?? '') as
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
                if (doc.is_encrypted)
                    throw new Error('Document is Vault-encrypted and inaccessible via MCP.');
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
        case 'secrets_meta': {
            deps.policy.assertAllowed(client, 'devledger:read');
            if (client.secretMode === 'none') {
                throw new Error('Vault secret metadata access is disabled for this MCP client.');
            }
            if (String(args['action']) === 'list_meta') {
                const pid = asStr(args['projectId']) ?? null;
                return deps.db
                    .prepare(
                        `SELECT s.id, s.note_id, n.project_id, s.label, s.kind, s.updated_at
                         FROM note_secret_blocks s JOIN notes n ON n.id = s.note_id
                         WHERE s.deleted_at IS NULL AND n.deleted_at IS NULL
                           AND (? IS NULL OR n.project_id = ?)
                         ORDER BY s.kind, s.label LIMIT 50`,
                    )
                    .all(pid, pid);
            }
            const secretId = asStr(args['secretBlockId']) ?? '';
            const approval = deps.policy.createApprovalRequest(
                client.id,
                'secrets_meta:request_reveal',
                `Reveal Vault secret block ${secretId}: ${asStr(args['reason']) ?? 'requested by LLM'}`,
                { secretBlockId: secretId, envExampleHelper: envToExample('KEY=value') },
            );
            return {
                status: 'approval_required',
                approvalId: approval.id,
                message:
                    'Secret plaintext is never returned automatically. Approve this request in DevLedger → Settings → AI & MCP.',
            };
        }
        case 'auto_capture': {
            guardWrite();
            const res = executeAutoCapture(
                deps.db,
                deps.workspace,
                args as unknown as AutoCaptureInput,
                actor,
                scopeOpts,
            );
            return withIdempotency(res, ['note', 'task', 'tag', 'link']);
        }
        case 'trash': {
            const action = String(args['action']);
            if (action === 'list') {
                deps.policy.assertAllowed(client, 'devledger:read');
                return listTrashPage(deps.db, { limit: asNum(args['limit'], 20, 1, 50) });
            }
            if (action === 'restore') {
                guardWrite();
                restoreFromTrash(
                    deps.db,
                    asStr(args['entityType']) as EntityType,
                    asStr(args['entityId']) ?? '',
                    asStr(args['targetProjectId']) ?? null,
                );
                return withIdempotency({ restored: true }, ['trash', 'note', 'task', 'project', 'contact']);
            }
            if (action === 'request_purge') {
                const entityType = asStr(args['entityType']) as EntityType;
                const entityId = asStr(args['entityId']) ?? '';
                const approval = deps.policy.createApprovalRequest(
                    client.id,
                    'trash:purge',
                    `Permanently purge ${entityType} ${entityId} from Trash`,
                    { entityType, entityId },
                );
                return {
                    status: 'approval_required',
                    approvalId: approval.id,
                    message:
                        'Permanent deletion always requires human approval in DevLedger → Settings → AI & MCP.',
                };
            }
            throw new Error(`Unsupported trash action: ${action}`);
        }
        default:
            throw new Error(`Unknown MCP tool: ${toolName}`);
    }
}
