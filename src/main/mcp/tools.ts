import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
    ActorContext,
    AutoCaptureInput,
    BulkNoteAction,
    EntityType,
    McpClientRecord,
    NoteLifecycleStatus,
    ProjectDeleteMode,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import { extractNoteOutline, extractNoteSection, type TimeWindowPreset } from '../../domain/search-text.ts';
import { scanForPlaintextSecrets } from '../../domain/secret-scanner.ts';
import type { DocumentStorageService } from '../services/storage.ts';
import type { NotificationInboxService } from '../services/notification-inbox.ts';
import type { OllamaService } from '../services/ollama.ts';
import type { SecretBlockService } from '../services/secret-blocks.ts';
import type { BackgroundJobRunner } from '../services/background-job-runner.ts';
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
import type { McpPolicyService } from './policy.ts';
import {
    APPROVAL_GATED_ACTIONS,
    computeApprovalFingerprint,
    ENQUEUEABLE_JOBS,
    getApprovalActionKey,
    getApprovalRequiredScope,
    SAFE_UI_SETTING_KEYS,
    sanitizeArgsForApproval,
} from './approvals.ts';
import {
    CONTACTS_DOCS_READ_ACTIONS,
    OPS_READ_ACTIONS,
    TASKS_READ_ACTIONS,
    executeContactsDocsTool,
    executeOpsTool,
    executeTasksTool,
    executeTrashTool,
    type McpToolHelpers,
} from './tools-ops.ts';

import { COMPACT_MCP_TOOLS, type McpToolDefinition } from './tool-schemas.ts';
export { COMPACT_MCP_TOOLS, type McpToolDefinition };

export interface McpRuntimeDeps {
    db: Database.Database;
    workspace: WorkspaceService;
    operations: WorkspaceOperationsService;
    policy: McpPolicyService;
    documents?: DocumentStorageService | undefined;
    notifications?: NotificationInboxService | undefined;
    jobs?: BackgroundJobRunner | undefined;
    ollama?: OllamaService | undefined;
    secretBlocks?: SecretBlockService | undefined;
    onRemindersChanged?: (() => void) | undefined;
    onMutated?: ((topics: WorkspaceMutationTopic[]) => void) | undefined;
}

const ENV_KEY_LINE_RE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/** Extracts strictly `.env` variable names (drops all values, comments, and non-assignment lines). */
function extractStrictEnvKeys(plaintext: string): string[] {
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const line of plaintext.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = ENV_KEY_LINE_RE.exec(trimmed);
        if (match && match[1] && !seen.has(match[1])) {
            seen.add(match[1]);
            keys.push(match[1]);
        }
    }
    return keys;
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
    bypassApprovalGate = false,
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
        (toolName === 'tasks' && !TASKS_READ_ACTIONS.has(String(args['action']))) ||
        (toolName === 'ops' && !OPS_READ_ACTIONS.has(String(args['action']))) ||
        (toolName === 'contacts_docs' && !CONTACTS_DOCS_READ_ACTIONS.has(String(args['action']))) ||
        (toolName === 'trash' && args['action'] !== 'list');

    if (idempotencyKey && isMutating && !bypassApprovalGate) {
        const cached = deps.policy.getIdempotentResponse(client.id, idempotencyKey);
        if (cached !== undefined) return cached;
    }

    const withIdempotency = (result: unknown, topics?: WorkspaceMutationTopic[]): unknown => {
        if (idempotencyKey && isMutating && !bypassApprovalGate) {
            deps.policy.storeIdempotentResponse(client.id, idempotencyKey, result);
        }
        if (topics?.length) deps.onMutated?.(topics);
        return result;
    };

    const guardWrite = (projectId?: string | null) => {
        deps.policy.assertAllowed(client, 'devledger:write', projectId);
        if (!bypassApprovalGate) deps.policy.assertWriteRateLimit(client.id);
    };
    const guardDelete = (projectId?: string | null) => {
        deps.policy.assertAllowed(client, 'devledger:delete', projectId);
        if (!bypassApprovalGate) deps.policy.assertWriteRateLimit(client.id);
    };
    const helpers: McpToolHelpers = {
        asStr,
        asNum,
        asStrArr,
        stripUndefined,
        guardWrite,
        guardDelete,
        withIdempotency,
    };

    const toolKey = getApprovalActionKey(toolName, args);
    if (!bypassApprovalGate && APPROVAL_GATED_ACTIONS.has(toolKey)) {
        const requiredScope = getApprovalRequiredScope(toolKey, args);
        deps.policy.assertAllowed(client, requiredScope);
        deps.policy.assertWriteRateLimit(client.id);

        const sanitizedArgs = sanitizeArgsForApproval(args);
        const approvalPayload = {
            toolName,
            args: sanitizedArgs,
            reason: asStr(args['reason']) ?? null,
        };
        const fingerprint = computeApprovalFingerprint(toolKey, approvalPayload);
        const existing = deps.policy.findApprovalByFingerprint(client.id, toolKey, fingerprint);
        if (existing?.status === 'pending') {
            return {
                status: 'approval_required',
                approvalId: existing.id,
                deduplicated: true,
                message:
                    'Approval is already pending in DevLedger → Settings → MCP. Wait for the user to approve or deny it there.',
            };
        }
        if (existing?.status === 'denied') {
            deps.policy.notifyDeniedRetry(existing.id);
            return {
                status: 'denied',
                approvalId: existing.id,
                message:
                    'This request was denied by the user in DevLedger → Settings → MCP and will not execute.',
            };
        }
        if (existing?.status === 'approved') {
            return {
                status: 'already_approved_and_executed',
                approvalId: existing.id,
                message: 'This exact request was already approved and executed in DevLedger.',
            };
        }

        let projectId: string | null = null;
        if (toolKey === 'projects:trash' || toolKey === 'projects:archive') {
            projectId = asStr(args['id']) ?? null;
        } else if (toolKey === 'folders:delete') {
            projectId = asStr(args['projectId']) ?? null;
        } else if (toolKey === 'notes_write:trash' || toolKey === 'notes_write:restore_version') {
            const note = deps.workspace.getNoteById(asStr(args['id']) ?? '');
            if (note.locked) throw new Error('Note is Vault-locked and cannot be modified via MCP.');
            projectId = note.projectId;
        } else if (toolKey === 'tasks:trash') {
            const task = deps.workspace.getTaskById(asStr(args['id']) ?? asStr(args['taskId']) ?? '');
            if (!task) throw new Error('Task not found.');
            projectId = task.projectId;
        }
        if (projectId) deps.policy.assertAllowed(client, requiredScope, projectId);

        if (toolKey === 'ops:set_ui_setting') {
            const key = asStr(args['settingKey']) ?? '';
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
        }
        if (toolKey === 'ops:enqueue_job') {
            const jobKind = asStr(args['jobKind']) ?? '';
            if (!ENQUEUEABLE_JOBS.has(jobKind)) {
                throw new Error(`Unsupported jobKind: ${jobKind}`);
            }
        }
        if (
            toolKey === 'notes_write:bulk' ||
            toolKey === 'tasks:bulk' ||
            toolKey === 'contacts_docs:bulk_docs'
        ) {
            const bulk = args['bulkAction'] as { type?: unknown } | undefined;
            if (!bulk || typeof bulk !== 'object' || typeof bulk.type !== 'string') {
                throw new Error('bulkAction object with type is required.');
            }
        }

        const approval = deps.policy.createApprovalRequest(client.id, toolKey, `Execute ${toolKey}`, {
            ...approvalPayload,
            fingerprint,
        });
        return {
            status: 'approval_required',
            approvalId: approval.id,
            message:
                'This action requires human approval in DevLedger → Settings → MCP. It executes automatically once approved.',
        };
    }

    switch (toolName) {
        case 'workspace_pulse': {
            deps.policy.assertAllowed(client, 'devledger:read');
            if (args['detail'] === 'dashboard') {
                return deps.workspace.dashboardSummary();
            }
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
                    query: asStr(args['query']),
                    limit: asNum(args['limit'], 50, 1, 50),
                    offset: asNum(args['offset'], 0, 0, 100_000),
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
            if (action === 'trash') {
                guardDelete(id);
                const mode: ProjectDeleteMode = asStr(args['mode']) === 'detach' ? 'detach' : 'cascade';
                return withIdempotency(deps.workspace.removeProject(id, mode), [
                    'project',
                    'note',
                    'task',
                    'document',
                    'trash',
                ]);
            }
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
                    query: asStr(args['query']),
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
            if (action === 'bulk') {
                const bulkAction = args['bulkAction'] as BulkNoteAction | undefined;
                if (!bulkAction || typeof bulkAction !== 'object' || typeof bulkAction.type !== 'string') {
                    throw new Error('bulkAction object with type is required.');
                }
                const ids = (asStrArr(args['ids']) ?? []).slice(0, 200);
                if (bulkAction.type === 'delete') guardDelete();
                else guardWrite();
                const res = deps.workspace.bulkNotes(ids, bulkAction);
                return withIdempotency(res, bulkAction.type === 'delete' ? ['note', 'trash'] : ['note']);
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
        case 'tasks':
            return executeTasksTool(deps, client, args, helpers);
        case 'ops':
            return executeOpsTool(deps, client, args, helpers);
        case 'contacts_docs':
            return executeContactsDocsTool(deps, client, args, helpers);
        case 'secrets_meta': {
            deps.policy.assertAllowed(client, 'devledger:read');
            if (client.secretMode === 'none') {
                throw new Error('Vault secret metadata access is disabled for this MCP client.');
            }
            const secretAction = String(args['action']);
            if (secretAction === 'list_meta') {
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

            const redeemSecret = (approvalId: string, secretBlockId: string) => {
                const meta = deps.db
                    .prepare(
                        `SELECT s.id, s.label, s.kind, n.project_id, n.locked
                         FROM note_secret_blocks s JOIN notes n ON n.id = s.note_id
                         WHERE s.id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
                    )
                    .get(secretBlockId) as
                    | { id: string; label: string; kind: string; project_id: string | null; locked: number }
                    | undefined;
                if (!meta) throw new Error('Secret block not found.');
                if (meta.locked) throw new Error('Secret block belongs to a Vault-locked note.');
                deps.policy.assertAllowed(client, 'devledger:read', meta.project_id);
                if (!deps.secretBlocks) {
                    throw new Error('Secret block service is unavailable.');
                }
                let plaintext = '';
                try {
                    const revealed = deps.secretBlocks.reveal(secretBlockId);
                    plaintext = revealed.plaintext;
                } catch (err) {
                    const msg = err instanceof Error ? err.message : '';
                    if (/locked|unlock/i.test(msg)) {
                        return {
                            status: 'vault_locked',
                            approvalId,
                            message:
                                'Approved, but the DevLedger Vault is locked. Unlock Vault locally and retry to read redacted variable names only.',
                        };
                    }
                    throw new Error('Could not read secret block metadata.');
                }
                const keys = meta.kind === 'env' ? extractStrictEnvKeys(plaintext) : [];
                return {
                    status: 'approved_redacted_keys',
                    approvalId,
                    secretBlockId,
                    label: meta.label,
                    kind: meta.kind,
                    keys,
                    redactedEnvExample: keys.map((k) => `${k}=`).join('\n'),
                    note:
                        meta.kind === 'env'
                            ? 'Secret values and comments are never returned over MCP — only variable names.'
                            : 'Only .env secret blocks expose redacted variable names; raw secret values are never returned over MCP.',
                };
            };

            if (secretAction === 'check_approval') {
                const approvalId = asStr(args['approvalId']) ?? '';
                if (!approvalId) throw new Error('approvalId is required.');
                const approval = deps.policy.getApprovalById(client.id, approvalId);
                if (!approval || approval.toolName !== 'secrets_meta:request_reveal') {
                    throw new Error('Approval request not found for this client.');
                }
                if (approval.status === 'pending') {
                    return {
                        status: 'approval_required',
                        approvalId: approval.id,
                        deduplicated: true,
                        message:
                            'Approval is still pending in DevLedger → Settings → MCP. Approve it there, then check again.',
                    };
                }
                if (approval.status === 'denied' || approval.status === 'expired') {
                    if (approval.status === 'denied') deps.policy.notifyDeniedRetry(approval.id);
                    return {
                        status: 'denied',
                        approvalId: approval.id,
                        message:
                            'This request was denied or expired in DevLedger → Settings → MCP and is not allowed.',
                    };
                }
                const targetSecretId =
                    typeof approval.payload['secretBlockId'] === 'string'
                        ? approval.payload['secretBlockId']
                        : '';
                if (!targetSecretId) throw new Error('Approval payload is missing secretBlockId.');
                return redeemSecret(approval.id, targetSecretId);
            }

            if (secretAction !== 'request_reveal') {
                throw new Error(`Unsupported secrets_meta action: ${secretAction}`);
            }

            const secretId = asStr(args['secretBlockId']) ?? '';
            if (!secretId) throw new Error('secretBlockId is required.');
            const meta = deps.db
                .prepare(
                    `SELECT s.id, s.label, s.kind, n.project_id, n.locked
                     FROM note_secret_blocks s JOIN notes n ON n.id = s.note_id
                     WHERE s.id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL`,
                )
                .get(secretId) as
                | { id: string; label: string; kind: string; project_id: string | null; locked: number }
                | undefined;
            if (!meta) throw new Error('Secret block not found.');
            if (meta.locked) throw new Error('Secret block belongs to a Vault-locked note.');
            deps.policy.assertAllowed(client, 'devledger:read', meta.project_id);

            const fingerprint = computeApprovalFingerprint('secrets_meta:request_reveal', {
                secretBlockId: secretId,
            });
            const existingApproval = deps.policy.findApprovalByFingerprint(
                client.id,
                'secrets_meta:request_reveal',
                fingerprint,
            );
            if (existingApproval?.status === 'pending') {
                return {
                    status: 'approval_required',
                    approvalId: existingApproval.id,
                    deduplicated: true,
                    message:
                        'Approval is already pending in DevLedger → Settings → MCP. Approve it there, then call request_reveal or check_approval to fetch redacted variable names only (values are never exposed).',
                };
            }
            if (existingApproval?.status === 'denied') {
                deps.policy.notifyDeniedRetry(existingApproval.id);
                return {
                    status: 'denied',
                    approvalId: existingApproval.id,
                    message:
                        'This request was denied by the user in DevLedger → Settings → MCP and is not allowed.',
                };
            }
            if (existingApproval?.status === 'approved') {
                return redeemSecret(existingApproval.id, secretId);
            }
            const approvalReason = asStr(args['reason']);
            const approval = deps.policy.createApprovalRequest(
                client.id,
                'secrets_meta:request_reveal',
                `Share redacted variable names (no values) for Vault secret block “${meta.label}” (${secretId}): ${approvalReason ?? 'requested by LLM'}`,
                {
                    secretBlockId: secretId,
                    mode: 'redacted_keys_only',
                    reason: approvalReason ?? null,
                    fingerprint,
                },
            );
            return {
                status: 'approval_required',
                approvalId: approval.id,
                message:
                    'Approve this request in DevLedger → Settings → MCP, then call request_reveal or check_approval with approvalId to receive redacted .env variable names only (values are never exposed).',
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
        case 'trash':
            return executeTrashTool(deps, client, args, helpers);
        default:
            throw new Error(`Unknown MCP tool: ${toolName}`);
    }
}
