import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../src/main/database/connection.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { NotificationInboxService } from '../../src/main/services/notification-inbox.ts';
import { VaultService } from '../../src/main/services/vault.ts';
import { SecretBlockService } from '../../src/main/services/secret-blocks.ts';
import {
    createNoteFolder,
    deleteNoteFolder,
    moveNoteFolder,
} from '../../src/main/services/workspace/note-folders.ts';
import { buildProjectContextPack } from '../../src/main/services/context-pack.ts';
import {
    isMcpApprovalNotification,
    isMcpDeniedRetryNotification,
} from '../../src/domain/mcp-approval-notification.ts';
import { McpGatewayService } from '../../src/main/mcp/gateway.ts';
import { handleMcpJsonRpc } from '../../src/main/mcp/protocol.ts';

test('Notes Explorer folders, Auto-Ledger, OCC, idempotency, NDA policy, and MCP security work end to end', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'devledger-mcp-'));
    const db = openDatabase(join(dir, 'test.sqlite'));
    try {
        const ws = new WorkspaceService(db);
        const ops = new WorkspaceOperationsService(db);
        const gw = new McpGatewayService(db, ws, ops);
        const deps = { db, workspace: ws, operations: ops, policy: gw.policy };

        const projA = ws.createProject({ name: 'StayLuxe', type: 'ongoing', cloudMcpAllowed: true });
        const ndaProj = ws.createProject({ name: 'Bank NDA', type: 'ongoing', cloudMcpAllowed: false });

        // Folder tree CRUD + cycle rejection + safe delete reparent
        const rootFolder = createNoteFolder(db, { projectId: projA.id, name: 'Architecture' });
        const childFolder = createNoteFolder(db, {
            projectId: projA.id,
            parentId: rootFolder.id,
            name: 'ADRs',
        });
        assert.throws(() => moveNoteFolder(db, rootFolder.id, { parentId: childFolder.id }), /subfolders/i);
        const noteInChild = ws.createNote({
            projectId: projA.id,
            folderId: childFolder.id,
            title: 'Keep me safe',
            content: 'Important doc.',
        });
        const moved = deleteNoteFolder(db, childFolder.id, 'reparent_notes');
        assert.equal(moved.movedNotes, 1);
        assert.equal(ws.getNoteById(noteInChild.id).folderId, rootFolder.id);

        // Local Full Access client vs Remote HTTP client
        const local = gw.createClient({ name: 'Claude Code', transport: 'stdio', preset: 'full_access' });
        const remote = gw.createClient({ name: 'ChatGPT', transport: 'http', preset: 'full_access' });

        // Initialize returns Auto-Ledger instructions
        const initRes = handleMcpJsonRpc(deps, local.client, { jsonrpc: '2.0', id: 1, method: 'initialize' });
        assert.match(JSON.stringify(initRes?.result), /AUTO-LEDGER/i);

        // Auto-capture ADR + dedup + secret leak block
        const callTool = (client: typeof local.client, name: string, args: Record<string, unknown>) =>
            handleMcpJsonRpc(deps, client, {
                jsonrpc: '2.0',
                id: 2,
                method: 'tools/call',
                params: { name, arguments: args },
            })?.result as { content: Array<{ text: string }>; isError: boolean };

        const adr1 = callTool(local.client, 'auto_capture', {
            projectHint: 'StayLuxe',
            eventType: 'adr',
            title: 'Use Postgres advisory locks',
            content: 'Switched from Redis locks for HA failover safety.',
            summary: 'Use Postgres advisory locks instead of Redis.',
            keyFacts: ['Redis HA failover dropped locks.'],
            searchTerms: ['redis', 'postgres', 'advisory lock'],
            idempotencyKey: 'idem-1',
        });
        assert.equal(adr1.isError, false);
        const adrData = JSON.parse(adr1.content[0]!.text) as { entityId: string; folderPath: string };
        assert.equal(adrData.folderPath, 'Architecture/ADRs');

        // Idempotent replay returns same entity
        const replay = callTool(local.client, 'auto_capture', {
            projectHint: 'StayLuxe',
            eventType: 'adr',
            title: 'Use Postgres advisory locks',
            content: 'Switched from Redis locks for HA failover safety.',
            idempotencyKey: 'idem-1',
        });
        assert.equal(JSON.parse(replay.content[0]!.text).entityId, adrData.entityId);

        // Secret leak blocked on ordinary note
        const leakAttempt = callTool(local.client, 'notes_write', {
            action: 'create',
            projectId: projA.id,
            title: 'Oops',
            content: 'OPENAI=sk-proj-1234567890abcdefghijklmnop',
        });
        assert.equal(leakAttempt.isError, true);

        // OCC conflict detection
        const staleUpdate = callTool(local.client, 'notes_write', {
            action: 'update',
            id: adrData.entityId,
            content: 'Stale write',
            expectedVersion: 99,
        });
        assert.equal(staleUpdate.isError, true);
        assert.match(staleUpdate.content[0]!.text, /Conflict/i);

        // Soft-delete requires human approval, executes on approval, and never re-executes on retry
        const trashReq = JSON.parse(
            callTool(local.client, 'notes_write', { action: 'trash', id: adrData.entityId }).content[0]!.text,
        );
        assert.equal(trashReq.status, 'approval_required');
        const trashReqDup = JSON.parse(
            callTool(local.client, 'notes_write', { action: 'trash', id: adrData.entityId }).content[0]!.text,
        );
        assert.equal(trashReqDup.deduplicated, true);
        assert.equal(trashReqDup.approvalId, trashReq.approvalId);
        assert.equal(gw.listPendingApprovals().length, 1);

        await gw.resolveApproval(trashReq.approvalId, 'approved');
        assert.equal(gw.listPendingApprovals().length, 0);
        const trashRetry = JSON.parse(
            callTool(local.client, 'notes_write', { action: 'trash', id: adrData.entityId }).content[0]!.text,
        );
        assert.equal(trashRetry.status, 'already_approved_and_executed');

        // Permanent purge queues approval instead of deleting blindly
        const purgeReq = callTool(local.client, 'trash', {
            action: 'request_purge',
            entityType: 'note',
            entityId: adrData.entityId,
        });
        assert.equal(JSON.parse(purgeReq.content[0]!.text).status, 'approval_required');
        assert.equal(gw.listPendingApprovals().length, 1);

        // NDA project physically blocked for remote HTTP client
        const ndaRead = callTool(remote.client, 'projects', { action: 'get', id: ndaProj.id });
        assert.equal(ndaRead.isError, true);
        assert.match(ndaRead.content[0]!.text, /NDA/i);

        // Kill switch pauses all MCP access
        gw.setPaused(true);
        const pausedRes = callTool(local.client, 'workspace_pulse', {});
        assert.equal(pausedRes.isError, true);
        assert.match(pausedRes.content[0]!.text, /paused/i);

        // Context Pack scrubs accidental secrets cleanly
        ws.createNote({
            projectId: projA.id,
            title: 'ADR-009: Auth',
            content: 'Token sample sk-proj-9999999999abcdefghijklmnop',
            lifecycleStatus: 'accepted',
        });
        const pack = buildProjectContextPack(db, projA.id, 'agents_md');
        assert.doesNotMatch(pack.content, /9999999999/);
        assert.match(pack.content, /AUTO-LEDGER/i);
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('expanded MCP actions cover non-security manual tasks while blocking sensitive settings', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'devledger-mcp-full-'));
    const db = openDatabase(join(dir, 'test.sqlite'));
    try {
        const ws = new WorkspaceService(db);
        const ops = new WorkspaceOperationsService(db);
        const notifications = new NotificationInboxService(db);
        const gw = new McpGatewayService(db, ws, ops, undefined, { notifications });
        const deps = { db, workspace: ws, operations: ops, policy: gw.policy, notifications };
        const client = gw.createClient({
            name: 'Full Assistant',
            transport: 'stdio',
            preset: 'full_access',
        }).client;
        const call = (name: string, args: Record<string, unknown>) => {
            const reply = handleMcpJsonRpc(deps, client, {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name, arguments: args },
            })!;
            return reply.result as { content: Array<{ text: string }>; isError: boolean };
        };

        const proj = ws.createProject({ name: 'Alpha', type: 'ongoing' });
        const note = ws.createNote({ projectId: proj.id, title: 'Spec', content: '<p>Checklist item</p>' });

        // Dashboard detail
        const dash = JSON.parse(call('workspace_pulse', { detail: 'dashboard' }).content[0]!.text);
        assert.ok(Array.isArray(dash.readyTasks));

        // Tasks: create_from_note, relation_summaries, get_active_timer
        const converted = JSON.parse(
            call('tasks', {
                action: 'create_from_note',
                noteId: note.id,
                projectId: proj.id,
                title: 'Follow up spec',
            }).content[0]!.text,
        );
        assert.equal(converted.task.title, 'Follow up spec');
        const rel = JSON.parse(
            call('tasks', { action: 'relation_summaries', ids: [converted.task.id] }).content[0]!.text,
        );
        assert.ok(rel[converted.task.id]);
        assert.equal(call('tasks', { action: 'get_active_timer' }).isError, false);

        // Ops: templates CRUD, tag delete/forEntity, dependencies list, project graph, context pack
        const tpl = JSON.parse(
            call('ops', { action: 'create_template', name: 'Standup', content: '# Standup\n- Done' })
                .content[0]!.text,
        );
        assert.equal(
            JSON.parse(
                call('ops', { action: 'update_template', id: tpl.id, name: 'Daily Standup' }).content[0]!
                    .text,
            ).name,
            'Daily Standup',
        );
        const delTplReq = JSON.parse(call('ops', { action: 'delete_template', id: tpl.id }).content[0]!.text);
        assert.equal(delTplReq.status, 'approval_required');
        await gw.resolveApproval(delTplReq.approvalId, 'approved');
        assert.equal(
            ws.listNoteTemplates().some((item) => item.id === tpl.id),
            false,
        );

        const tag = JSON.parse(call('ops', { action: 'create_tag', name: 'backend' }).content[0]!.text);
        call('ops', { action: 'assign_tag', targetType: 'note', targetId: note.id, tagId: tag.id });
        const noteTags = JSON.parse(
            call('ops', { action: 'get_entity_tags', targetType: 'note', targetId: note.id }).content[0]!
                .text,
        );
        assert.equal(noteTags.length, 1);
        const delTagReq = JSON.parse(call('ops', { action: 'delete_tag', id: tag.id }).content[0]!.text);
        assert.equal(delTagReq.status, 'approval_required');
        await gw.resolveApproval(delTagReq.approvalId, 'approved');
        assert.equal(
            JSON.parse(
                call('ops', { action: 'get_entity_tags', targetType: 'note', targetId: note.id }).content[0]!
                    .text,
            ).length,
            0,
        );

        const depsRes = JSON.parse(
            call('ops', { action: 'list_dependencies', taskId: converted.task.id }).content[0]!.text,
        );
        assert.ok(depsRes.dependsOn && depsRes.blocks);
        const graph = JSON.parse(
            call('ops', { action: 'get_project_graph', projectId: proj.id }).content[0]!.text,
        );
        assert.ok(graph.nodes.length >= 2);
        const pack = JSON.parse(
            call('ops', { action: 'build_context_pack', projectId: proj.id, format: 'markdown' }).content[0]!
                .text,
        );
        assert.match(pack.content, /Alpha/);

        // Notifications inbox
        const notif = notifications.createSystemNotification('system', 'Ping', 'Body', 'mcp-test-notif');
        assert.equal(JSON.parse(call('ops', { action: 'unread_count' }).content[0]!.text).unreadCount, 1);
        assert.equal(
            JSON.parse(call('ops', { action: 'mark_notification_read', id: notif.id }).content[0]!.text).read,
            true,
        );
        assert.equal(
            JSON.parse(call('ops', { action: 'dismiss_notification', id: notif.id }).content[0]!.text)
                .dismissed,
            true,
        );

        // Safe UI settings allowlist blocks sensitive keys immediately; allowed keys require approval
        const blocked = call('ops', {
            action: 'set_ui_setting',
            settingKey: 'vault.deviceUnlockEnabled',
            settingValue: false,
        });
        assert.equal(blocked.isError, true);

        const setThemeReq = JSON.parse(
            call('ops', { action: 'set_ui_setting', settingKey: 'theme', settingValue: 'dark' }).content[0]!
                .text,
        );
        assert.equal(setThemeReq.status, 'approval_required');
        await gw.resolveApproval(setThemeReq.approvalId, 'denied');
        assert.equal(gw.listPendingApprovals().length, 0);
        assert.notEqual(
            JSON.parse(call('ops', { action: 'get_ui_settings' }).content[0]!.text).theme,
            'dark',
        );
        const deniedRetry = JSON.parse(
            call('ops', { action: 'set_ui_setting', settingKey: 'theme', settingValue: 'dark' }).content[0]!
                .text,
        );
        assert.equal(deniedRetry.status, 'denied');
        assert.equal(gw.listPendingApprovals().length, 0);

        const setThemeReq2 = JSON.parse(
            call('ops', { action: 'set_ui_setting', settingKey: 'theme', settingValue: 'light' }).content[0]!
                .text,
        );
        assert.equal(setThemeReq2.status, 'approval_required');
        await gw.resolveApproval(setThemeReq2.approvalId, 'approved');
        assert.equal(JSON.parse(call('ops', { action: 'get_ui_settings' }).content[0]!.text).theme, 'light');

        // Trash empty & project soft-delete require approval
        const emptyReq = JSON.parse(call('trash', { action: 'request_empty' }).content[0]!.text);
        assert.equal(emptyReq.status, 'approval_required');
        const emptyReqDup = JSON.parse(call('trash', { action: 'request_empty' }).content[0]!.text);
        assert.equal(emptyReqDup.deduplicated, true);
        const projTrashReq = JSON.parse(
            call('projects', { action: 'trash', id: proj.id, mode: 'detach' }).content[0]!.text,
        );
        assert.equal(projTrashReq.status, 'approval_required');
        await gw.resolveApproval(projTrashReq.approvalId, 'approved');
        assert.equal(
            gw.listPendingApprovals().some((item) => item.id === projTrashReq.approvalId),
            false,
        );
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('secrets_meta:request_reveal deduplicates approvals and returns only redacted env keys after approval', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'devledger-mcp-secret-'));
    const db = openDatabase(join(dir, 'test.sqlite'));
    try {
        const ws = new WorkspaceService(db);
        const ops = new WorkspaceOperationsService(db);
        const vault = new VaultService(db);
        await vault.setup('correct-horse-battery-staple-99');
        const secretBlocks = new SecretBlockService(db, vault);
        const notifications = new NotificationInboxService(db);
        const dispatched: Array<{ id: string; title: string; body: string; entityId: string | null }> = [];
        const mutatedTopics: string[][] = [];
        const gw = new McpGatewayService(
            db,
            ws,
            ops,
            (topics) => {
                mutatedTopics.push(topics);
            },
            {
                secretBlocks,
                notifications,
                onDispatchNotifications: (items) => {
                    dispatched.push(...items);
                    return true;
                },
            },
        );
        const deps = { db, workspace: ws, operations: ops, policy: gw.policy, secretBlocks };
        const client = gw.createClient({
            name: 'Env Helper',
            transport: 'stdio',
            preset: 'read_only',
            secretMode: 'approval_required',
        }).client;
        const call = (args: Record<string, unknown>) => {
            const reply = handleMcpJsonRpc(deps, client, {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'secrets_meta', arguments: args },
            })!;
            return JSON.parse((reply.result as { content: Array<{ text: string }> }).content[0]!.text);
        };

        const proj = ws.createProject({ name: 'StayLuxe', type: 'ongoing' });
        const note = ws.createNote({ projectId: proj.id, title: 'Env', content: '<p>env note</p>' });
        const created = secretBlocks.create({
            noteId: note.id,
            label: 'StayLuxe BE env',
            kind: 'env',
            plaintext: [
                '# OLD_TOKEN=sk_live_COMMENT_SECRET',
                'RAW_UNKEYED_SECRET_LINE',
                'API_KEY=sk_live_SUPER_SECRET',
                'export DB_URL=postgres://user:pass@host/db',
            ].join('\n'),
        });

        // First & second requests before approval must deduplicate to 1 approval row
        const req1 = call({ action: 'request_reveal', secretBlockId: created.id, reason: 'docs' });
        const req2 = call({ action: 'request_reveal', secretBlockId: created.id, reason: 'docs again' });
        assert.equal(req1.status, 'approval_required');
        assert.equal(req2.status, 'approval_required');
        assert.equal(req2.deduplicated, true);
        assert.equal(req2.approvalId, req1.approvalId);
        const pending = gw.listPendingApprovals();
        assert.equal(pending.length, 1);
        assert.equal(pending[0]?.actionLabel, 'Share redacted .env variable names (no values)');
        assert.equal(pending[0]?.targetLabel, 'StayLuxe BE env (env)');
        assert.equal(pending[0]?.noteTitle, 'Env');
        assert.equal(pending[0]?.noteId, note.id);
        assert.equal(pending[0]?.projectName, 'StayLuxe');
        assert.equal(pending[0]?.projectId, proj.id);
        assert.equal(pending[0]?.targetEntityType, 'note');
        assert.equal(pending[0]?.targetEntityId, note.id);
        assert.equal(pending[0]?.reason, 'docs');

        // Approval request creates exactly 1 Inbox + dispatched notification (no duplicate on dedup, no secrets)
        assert.equal(dispatched.length, 1);
        assert.equal(dispatched[0]?.entityId, req1.approvalId);
        assert.equal(
            dispatched[0]?.title,
            'AI approval request · Share redacted .env variable names (no values)',
        );
        assert.match(dispatched[0]?.body ?? '', /StayLuxe BE env \(env\)/);
        assert.match(dispatched[0]?.body ?? '', /Note: Env/);
        assert.match(dispatched[0]?.body ?? '', /Project: StayLuxe/);
        assert.match(dispatched[0]?.body ?? '', /Reason: docs/);
        assert.match(dispatched[0]?.body ?? '', /By Env Helper/);
        assert.doesNotMatch(
            `${dispatched[0]?.title}\n${dispatched[0]?.body}`,
            /SUPER_SECRET|COMMENT_SECRET|RAW_UNKEYED|postgres:\/\/user:pass/,
        );
        const unread = notifications.list('unread', 10);
        assert.equal(unread.length, 1);
        assert.equal(isMcpApprovalNotification(unread[0]!), true);
        assert.equal(
            mutatedTopics.some((t) => t.includes('mcp')),
            true,
        );

        // check_approval reports pending while unresolved
        const checkPending = call({ action: 'check_approval', approvalId: req1.approvalId });
        assert.equal(checkPending.status, 'approval_required');
        assert.equal(checkPending.approvalId, req1.approvalId);

        // After approval, notification is dismissed and only strict env variable names are returned
        await gw.resolveApproval(req1.approvalId, 'approved');
        assert.equal(gw.listPendingApprovals().length, 0);
        assert.equal(notifications.list('unread', 10).length, 0);
        const approved = call({ action: 'request_reveal', secretBlockId: created.id });
        assert.equal(approved.status, 'approved_redacted_keys');
        assert.deepEqual(approved.keys, ['API_KEY', 'DB_URL']);
        assert.equal(approved.redactedEnvExample, 'API_KEY=\nDB_URL=');
        const checkedApproved = call({ action: 'check_approval', approvalId: req1.approvalId });
        assert.equal(checkedApproved.status, 'approved_redacted_keys');
        assert.deepEqual(checkedApproved.keys, ['API_KEY', 'DB_URL']);
        const serialized = JSON.stringify(approved);
        assert.doesNotMatch(serialized, /SUPER_SECRET|COMMENT_SECRET|RAW_UNKEYED|postgres:\/\/user:pass/);

        // When Vault is locked, returns vault_locked without leaking anything
        vault.lock();
        const locked = call({ action: 'request_reveal', secretBlockId: created.id });
        assert.equal(locked.status, 'vault_locked');

        // Denied secret requests never allow access, never re-queue, and disappear from Inbox & pending list
        await vault.unlockWithPassphrase('correct-horse-battery-staple-99');
        const deniedBlock = secretBlocks.create({
            noteId: note.id,
            label: 'StayLuxe Prod Secret',
            kind: 'env',
            plaintext: 'PROD_KEY=super_secret_prod_value',
        });
        const denyReq = call({ action: 'request_reveal', secretBlockId: deniedBlock.id, reason: 'check' });
        assert.equal(denyReq.status, 'approval_required');
        assert.equal(notifications.list('unread', 10).length, 1);
        await gw.resolveApproval(denyReq.approvalId, 'denied');
        assert.equal(gw.listPendingApprovals().length, 0);
        assert.equal(notifications.list('unread', 10).length, 0);
        const retryDenied = call({ action: 'request_reveal', secretBlockId: deniedBlock.id });
        assert.equal(retryDenied.status, 'denied');
        const checkDenied = call({ action: 'check_approval', approvalId: denyReq.approvalId });
        assert.equal(checkDenied.status, 'denied');
        assert.equal(gw.listPendingApprovals().length, 0);

        // Retrying a rejected request emits exactly 1 throttled blocked-retry notification pointing at that decision
        const retryDeniedDup = call({ action: 'request_reveal', secretBlockId: deniedBlock.id });
        assert.equal(retryDeniedDup.status, 'denied');
        const blockedNotifs = notifications
            .list('unread', 10)
            .filter((item) => isMcpDeniedRetryNotification(item));
        assert.equal(blockedNotifs.length, 1);
        assert.equal(blockedNotifs[0]?.entityId, denyReq.approvalId);
        assert.match(blockedNotifs[0]?.body ?? '', /Previously rejected/);

        // Resolved history lists both approved and rejected requests per client and supports removal
        const allResolved = gw.listResolvedApprovals({ clientId: client.id });
        assert.equal(allResolved.length, 2);
        assert.equal(gw.listResolvedApprovals({ clientId: client.id, status: 'approved' }).length, 1);
        assert.equal(gw.listResolvedApprovals({ clientId: client.id, status: 'denied' }).length, 1);

        // Removing a rejection allows the AI to submit a new pending request
        gw.removeApproval(denyReq.approvalId);
        const rereqAfterRemoveDeny = call({ action: 'request_reveal', secretBlockId: deniedBlock.id });
        assert.equal(rereqAfterRemoveDeny.status, 'approval_required');
        assert.notEqual(rereqAfterRemoveDeny.approvalId, denyReq.approvalId);
        assert.throws(() => gw.removeApproval(rereqAfterRemoveDeny.approvalId), /pending/i);
        await gw.resolveApproval(rereqAfterRemoveDeny.approvalId, 'denied');

        // Removing an approval revokes access so future calls must ask for approval again
        gw.removeApproval(req1.approvalId);
        assert.throws(() => call({ action: 'check_approval', approvalId: req1.approvalId }));
        const rereqAfterRevoke = call({ action: 'request_reveal', secretBlockId: created.id });
        assert.equal(rereqAfterRevoke.status, 'approval_required');
        assert.notEqual(rereqAfterRevoke.approvalId, req1.approvalId);

        // clearResolvedApprovals removes only the requested status for that client
        const cleared = gw.clearResolvedApprovals(client.id, 'denied');
        assert.equal(cleared, 1);
        assert.equal(gw.listResolvedApprovals({ clientId: client.id, status: 'denied' }).length, 0);
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
