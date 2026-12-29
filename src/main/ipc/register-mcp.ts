import { z } from 'zod';
import type {
    AutoCaptureInput,
    EntityType,
    McpClientCreateInput,
    McpScope,
    NoteMemoryCard,
    SearchInput,
} from '../../shared/contracts.js';
import type { TimeWindowPreset } from '../../domain/search-text.ts';
import { buildProjectContextPack, buildRedactedEnvExample } from '../services/context-pack.ts';
import { executeAutoCapture } from '../services/workspace/auto-capture.ts';
import { getWorkDigest, getWorkspacePulse } from '../services/workspace/digests.ts';
import {
    createNoteFolder,
    deleteNoteFolder,
    ensureDefaultProjectFolders,
    listNoteFolders,
    moveNoteFolder,
    renameNoteFolder,
} from '../services/workspace/note-folders.ts';
import { purgeFromTrash } from '../services/workspace/trash.ts';
import type { IpcHandlerContext, IpcRegistrar } from './contracts.ts';
import { idInput, noInput, searchInput } from './schemas.ts';

const lifecycleStatus = z.enum(['active', 'proposed', 'accepted', 'superseded', 'deprecated', 'resolved']);
const mcpScope = z.enum([
    'devledger:read',
    'devledger:write',
    'devledger:delete',
    'devledger:purge',
    'devledger:vault',
]);

export function registerMcpAndExplorerHandlers(register: IpcRegistrar, context: IpcHandlerContext): void {
    const { dependencies, workspace, mcp, documents, secretBlocks } = context;

    // Notes Explorer folders
    register('folders:list', z.string().uuid().nullable().optional(), (projectId) =>
        listNoteFolders(dependencies.db, projectId),
    );
    register(
        'folders:create',
        z.object({
            projectId: z.string().uuid().nullable().optional(),
            parentId: z.string().uuid().nullable().optional(),
            name: z.string().trim().min(1).max(120),
        }),
        (input) => {
            const folder = createNoteFolder(dependencies.db, input);
            dependencies.onWorkspaceMutated?.(['note']);
            return folder;
        },
    );
    register('folders:rename', z.tuple([idInput, z.string().trim().min(1).max(120)]), ([id, name]) => {
        const folder = renameNoteFolder(dependencies.db, id, name);
        dependencies.onWorkspaceMutated?.(['note']);
        return folder;
    });
    register(
        'folders:move',
        z.tuple([
            idInput,
            z.object({
                projectId: z.string().uuid().nullable().optional(),
                parentId: z.string().uuid().nullable().optional(),
            }),
        ]),
        ([id, target]) => {
            const folder = moveNoteFolder(dependencies.db, id, target);
            dependencies.onWorkspaceMutated?.(['note']);
            return folder;
        },
    );
    register(
        'folders:delete',
        z.tuple([idInput, z.enum(['reparent_notes', 'trash_notes']).optional()]),
        ([id, mode]) => {
            const res = deleteNoteFolder(dependencies.db, id, mode ?? 'reparent_notes');
            dependencies.onWorkspaceMutated?.(['note', 'trash']);
            return res;
        },
    );
    register('folders:ensureDefaults', idInput, (projectId) => {
        const res = ensureDefaultProjectFolders(dependencies.db, projectId);
        dependencies.onWorkspaceMutated?.(['note']);
        return res;
    });

    // Enhanced Note operations (move, pin, Memory Card, versions)
    register(
        'notes:move',
        z.tuple([
            idInput,
            z.object({
                projectId: z.string().uuid().nullable().optional(),
                folderId: z.string().uuid().nullable().optional(),
            }),
        ]),
        ([id, target]) => {
            const note = workspace.moveNote(id, target);
            dependencies.onWorkspaceMutated?.(['note']);
            return note;
        },
    );
    register('notes:pin', z.tuple([idInput, z.boolean()]), ([id, pinned]) => {
        const note = workspace.pinNote(id, pinned);
        dependencies.onWorkspaceMutated?.(['note']);
        return note;
    });
    register(
        'notes:setMemoryCard',
        z.tuple([
            idInput,
            z.object({
                summary: z.string().max(320),
                keyFacts: z.array(z.string().max(200)).max(12),
                searchTerms: z.array(z.string().max(64)).max(20),
                lifecycleStatus,
                supersededById: z.string().uuid().nullable().optional(),
            }),
        ]),
        ([id, card]) => {
            const note = workspace.setNoteMemoryCard(id, card as NoteMemoryCard);
            dependencies.onWorkspaceMutated?.(['note']);
            return note;
        },
    );
    register(
        'notes:listVersions',
        z.tuple([idInput, z.number().int().min(1).max(100).optional()]),
        ([id, limit]) => workspace.listNoteVersions(id, limit ?? 20),
    );
    register('notes:restoreVersion', z.tuple([idInput, z.number().int().min(1)]), ([id, version]) => {
        const note = workspace.restoreNoteVersion(id, version);
        dependencies.onWorkspaceMutated?.(['note']);
        return note;
    });

    // FTS5 v2 search, pulse, digest, Auto-Ledger, Context Pack & .env.example
    register('search:queryV2', searchInput, (input) => workspace.searchV2(input as SearchInput));
    register('workspace:pulse', noInput, () => getWorkspacePulse(dependencies.db));
    register(
        'workspace:workDigest',
        z.object({
            projectId: z.string().uuid().nullable().optional(),
            window: z.enum(['today', 'yesterday', 'last_7_days', 'this_week', 'last_48_hours']).optional(),
            timeZone: z.string().max(64).optional(),
        }),
        (input) =>
            getWorkDigest(dependencies.db, {
                projectId: input.projectId ?? null,
                window: (input.window ?? 'last_7_days') as TimeWindowPreset,
                timeZone: input.timeZone,
            }),
    );
    register(
        'autoCapture:run',
        z.object({
            projectHint: z.string().max(160).nullable().optional(),
            eventType: z.enum([
                'adr',
                'rfc',
                'bug_report',
                'postmortem',
                'meeting',
                'runbook',
                'task',
                'blocker',
                'reminder',
                'time_entry',
            ]),
            title: z.string().trim().min(1).max(240),
            content: z.string().max(200_000),
            summary: z.string().max(320).optional(),
            keyFacts: z.array(z.string().max(200)).max(12).optional(),
            searchTerms: z.array(z.string().max(64)).max(20).optional(),
            tags: z.array(z.string().max(64)).max(8).optional(),
            priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
            dueDate: z
                .string()
                .regex(/^\d{4}-\d{2}-\d{2}$/)
                .nullable()
                .optional(),
            reminderDueAt: z.string().datetime().nullable().optional(),
            waitingContactName: z.string().max(160).nullable().optional(),
            taskId: z.string().uuid().nullable().optional(),
            durationMinutes: z.number().int().min(1).max(10_080).nullable().optional(),
            supersedesNoteId: z.string().uuid().nullable().optional(),
        }),
        (input) => {
            const res = executeAutoCapture(dependencies.db, workspace, input as AutoCaptureInput, {
                type: 'human',
            });
            dependencies.onWorkspaceMutated?.(['note', 'task', 'tag', 'link']);
            return res;
        },
    );
    register(
        'contextPack:build',
        z.tuple([idInput, z.enum(['markdown', 'agents_md', 'chatgpt_prompt']).optional()]),
        ([projectId, format]) => buildProjectContextPack(dependencies.db, projectId, format ?? 'markdown'),
    );
    register('secrets:envExample', idInput, (blockId) => {
        const revealed = secretBlocks.reveal(blockId);
        return buildRedactedEnvExample(revealed.plaintext);
    });

    // MCP Gateway management
    register('mcp:status', noInput, () => mcp.getStatus());
    register('mcp:setPaused', z.boolean(), (paused) => {
        const status = mcp.setPaused(paused);
        dependencies.onWorkspaceMutated?.(['mcp']);
        return status;
    });
    register('mcp:startHttp', z.number().int().min(1024).max(65535).optional(), async (port) => {
        const status = await mcp.startHttp(port);
        dependencies.onWorkspaceMutated?.(['mcp']);
        return status;
    });
    register('mcp:stopHttp', noInput, async () => {
        const status = await mcp.stopHttp();
        dependencies.onWorkspaceMutated?.(['mcp']);
        return status;
    });
    register('mcp:listClients', noInput, () => mcp.listClients());
    register(
        'mcp:createClient',
        z.object({
            name: z.string().trim().min(1).max(80),
            transport: z.enum(['stdio', 'http']),
            preset: z.enum(['read_only', 'assistant', 'full_access', 'custom']).optional(),
            scopes: z.array(mcpScope).optional(),
            projectIds: z.array(idInput).nullable().optional(),
            secretMode: z.enum(['none', 'meta_only', 'approval_required']).optional(),
            autonomyMode: z.enum(['manual', 'smart_auto', 'full_auto']).optional(),
            toolProfile: z.enum(['compact', 'full']).optional(),
        }),
        (input) => {
            const created = mcp.createClient(input as McpClientCreateInput);
            dependencies.onWorkspaceMutated?.(['mcp']);
            return created;
        },
    );
    register(
        'mcp:updateClient',
        z.tuple([
            idInput,
            z.object({
                enabled: z.boolean().optional(),
                scopes: z.array(mcpScope).optional(),
                projectIds: z.array(idInput).nullable().optional(),
                secretMode: z.enum(['none', 'meta_only', 'approval_required']).optional(),
                autonomyMode: z.enum(['manual', 'smart_auto', 'full_auto']).optional(),
                toolProfile: z.enum(['compact', 'full']).optional(),
            }),
        ]),
        ([id, patch]) => {
            const updated = mcp.updateClient(id, {
                ...patch,
                scopes: patch.scopes as McpScope[] | undefined,
            });
            dependencies.onWorkspaceMutated?.(['mcp']);
            return updated;
        },
    );
    register('mcp:revokeClient', idInput, (id) => {
        mcp.revokeClient(id);
        dependencies.onWorkspaceMutated?.(['mcp']);
    });
    register('mcp:listApprovals', noInput, () => mcp.listPendingApprovals());
    register(
        'mcp:resolveApproval',
        z.tuple([idInput, z.enum(['approved', 'denied'])]),
        async ([id, decision]) => {
            const resolved = mcp.resolveApproval(id, decision);
            if (decision === 'approved' && resolved.toolName === 'trash:purge') {
                const payload = JSON.parse(resolved.payloadPreview) as {
                    entityType?: EntityType;
                    entityId?: string;
                };
                if (payload.entityType && payload.entityId) {
                    await purgeFromTrash(dependencies.db, documents, payload.entityType, payload.entityId);
                    dependencies.onWorkspaceMutated?.(['trash']);
                }
            }
            dependencies.onWorkspaceMutated?.(['mcp']);
            return resolved;
        },
    );
}
