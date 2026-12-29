import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../../src/main/database/connection.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import {
    createNoteFolder,
    deleteNoteFolder,
    moveNoteFolder,
} from '../../src/main/services/workspace/note-folders.ts';
import { buildProjectContextPack } from '../../src/main/services/context-pack.ts';
import { McpGatewayService } from '../../src/main/mcp/gateway.ts';
import { handleMcpJsonRpc } from '../../src/main/mcp/protocol.ts';

test('Notes Explorer folders, Auto-Ledger, OCC, idempotency, NDA policy, and MCP security work end to end', () => {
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

        // Soft-delete moves to Trash (recoverable!)
        const trashRes = callTool(local.client, 'notes_write', { action: 'trash', id: adrData.entityId });
        assert.equal(JSON.parse(trashRes.content[0]!.text).recoverable, true);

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
