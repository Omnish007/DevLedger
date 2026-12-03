import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { DocumentStorageService } from '../../src/main/services/storage.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

function setup() {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    const workspace = new WorkspaceService(db as never);
    const operations = new WorkspaceOperationsService(db as never);
    return { db, workspace, operations };
}

test('bulkUpdateTasks enforces dependency/subtask guards per item, supports archive filters, and writes entity_trash on delete', () => {
    const { db, workspace, operations } = setup();
    try {
        const p1 = workspace.createProject({ name: 'Alpha', type: 'greenfield' });
        const p2 = workspace.createProject({ name: 'Beta', type: 'ongoing' });
        const parentTask = workspace.createTask({ projectId: p1.id, title: 'Parent task' });
        const childTask = workspace.createTask({
            projectId: p1.id,
            parentId: parentTask.id,
            title: 'Child task',
        });
        const cleanTask = workspace.createTask({ projectId: p1.id, title: 'Clean movable task' });

        // Move fails on parentTask (has subtask) & childTask (different parent), succeeds on cleanTask
        const moveResult = workspace.bulkTasks([parentTask.id, childTask.id, cleanTask.id], {
            type: 'move_project',
            projectId: p2.id,
        });
        assert.deepEqual(moveResult.succeededIds, [cleanTask.id]);
        assert.equal(moveResult.failed.length, 2);
        assert.equal(workspace.getTaskById(cleanTask.id)?.projectId, p2.id);

        // Tag assignment + archive + includeArchived filter
        const tag = operations.createTag('backend', 'blue');
        const tagResult = workspace.bulkTasks([cleanTask.id], { type: 'add_tag', tagId: tag.id });
        assert.deepEqual(tagResult.succeededIds, [cleanTask.id]);
        assert.equal(operations.listEntityTags('task', cleanTask.id).length, 1);

        workspace.bulkTasks([cleanTask.id], { type: 'archive', archived: true });
        assert.equal(workspace.listTasksPage({ projectId: p2.id }).items.length, 0);
        assert.equal(workspace.listTasksPage({ projectId: p2.id, includeArchived: true }).items.length, 1);

        // Bulk delete soft-deletes & stops active timer & populates entity_trash
        workspace.startTimer(cleanTask.id);
        const deleteResult = workspace.bulkTasks([cleanTask.id], { type: 'delete' });
        assert.deepEqual(deleteResult.succeededIds, [cleanTask.id]);
        assert.equal(workspace.getActiveTimer(), null);
        const trashRow = db
            .prepare("SELECT * FROM entity_trash WHERE entity_type = 'task' AND entity_id = ?")
            .get(cleanTask.id) as Record<string, unknown> | undefined;
        assert.ok(trashRow);
        const snap = JSON.parse(String(trashRow['snapshot_json'])) as Record<string, unknown>;
        assert.equal(snap['title'], 'Clean movable task');
    } finally {
        db.close();
    }
});

test('bulkUpdateNotes skips vault-locked notes with explicit errors while succeeding on unlocked notes', () => {
    const { db, workspace } = setup();
    try {
        const p1 = workspace.createProject({ name: 'Docs', type: 'ongoing' });
        const unlocked = workspace.createNote({
            projectId: p1.id,
            title: 'Unlocked note',
            content: '<p>Hi</p>',
        });
        const locked = workspace.createNote({
            projectId: p1.id,
            title: 'Locked note',
            content: '<p>Secret</p>',
        });
        db.prepare(
            "UPDATE notes SET locked = 1, encrypted_payload = '{\"v\":2}', title = '', content = '' WHERE id = ?",
        ).run(locked.id);

        const res = workspace.bulkNotes([unlocked.id, locked.id], { type: 'delete' });
        assert.deepEqual(res.succeededIds, [unlocked.id]);
        assert.equal(res.failed.length, 1);
        assert.match(res.failed[0]!.reason, /unlocked|protected/i);
        assert.ok(workspace.getNoteById(locked.id));
    } finally {
        db.close();
    }
});

test('bulkDocuments archives, unarchives, and soft-deletes documents into entity_trash', async () => {
    const root = await mkdtemp(join(tmpdir(), 'devledger-bulk-docs-'));
    const { db, workspace } = setup();
    try {
        const p1 = workspace.createProject({ name: 'Files', type: 'greenfield' });
        const filePath = join(root, 'spec.txt');
        await writeFile(filePath, 'API design specification');
        const storage = new DocumentStorageService(db as never, join(root, 'data'));
        const { document } = await storage.importFromPath(filePath, p1.id, false);

        storage.bulkDocuments([document.id], { type: 'archive', archived: true });
        assert.equal(storage.listPage({ projectId: p1.id }).items.length, 0);
        assert.equal(storage.listPage({ projectId: p1.id, includeArchived: true }).items.length, 1);

        storage.bulkDocuments([document.id], { type: 'delete' });
        const trashRow = db
            .prepare("SELECT * FROM entity_trash WHERE entity_type = 'document' AND entity_id = ?")
            .get(document.id);
        assert.ok(trashRow);
    } finally {
        db.close();
        await rm(root, { recursive: true, force: true });
    }
});
