import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { DocumentStorageService } from '../../src/main/services/storage.ts';
import {
    emptyWorkspaceTrash,
    listTrashPage,
    purgeFromTrash,
    restoreFromTrash,
} from '../../src/main/services/workspace/trash.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

function setup() {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    const workspace = new WorkspaceService(db as never);
    return { db, workspace };
}

test('Trash manager lists all 5 entity types, resolves parent-project conflicts on restore, and handles FK purge safely', async () => {
    const root = await mkdtemp(join(tmpdir(), 'devledger-trash-test-'));
    const { db, workspace } = setup();
    try {
        const storage = new DocumentStorageService(db as never, join(root, 'data'));

        const p1 = workspace.createProject({ name: 'Project One', type: 'greenfield' });
        const p2 = workspace.createProject({ name: 'Replacement Project', type: 'ongoing' });

        const parentTask = workspace.createTask({ projectId: p1.id, title: 'Parent Deliverable' });
        const childTask = workspace.createTask({
            projectId: p1.id,
            parentId: parentTask.id,
            title: 'Child Subtask',
        });
        const note = workspace.createNote({
            projectId: p1.id,
            title: 'Architecture Notes',
            content: '<p>Important design</p>',
        });
        const contact = workspace.createContact({ name: 'Jordan Lee', role: 'developer', projectId: p1.id });
        const sourcePath = join(root, 'runbook.txt');
        await writeFile(sourcePath, 'Incident response checklist');
        const { document } = await storage.importFromPath(sourcePath, p1.id, false);

        const row = db
            .prepare('SELECT object_relative_path FROM documents WHERE id = ?')
            .get(document.id) as { object_relative_path: string };
        const blobPath = join(root, 'data', row.object_relative_path);

        // Soft delete all entity types
        workspace.removeTask(childTask.id);
        workspace.removeNote(note.id);
        workspace.removeContact(contact.id);
        storage.softDeleteDocument(document.id);
        workspace.removeProject(p1.id); // Also cascades remaining parentTask cleanly

        const allTrash = listTrashPage(db as never, { limit: 50, offset: 0 });
        assert.equal(allTrash.total, 5);

        const trashedChild = allTrash.items.find((i) => i.entityId === childTask.id);
        assert.equal(trashedChild?.parentDeleted, true);

        // Restoring childTask fails without an active target project while p1 is still in Trash
        assert.throws(() => restoreFromTrash(db as never, 'task', childTask.id), /project is in Trash/i);

        // Restoring childTask into replacement active project p2 clears broken parent_id & succeeds
        restoreFromTrash(db as never, 'task', childTask.id, p2.id);
        const restoredTask = workspace.getTaskById(childTask.id);
        assert.equal(restoredTask?.projectId, p2.id);
        assert.equal(restoredTask?.parentId, null);

        // Restoring project p1 also restores its cascaded parentTask
        restoreFromTrash(db as never, 'project', p1.id);
        assert.ok(workspace.getProjectById(p1.id));
        assert.ok(workspace.getTaskById(parentTask.id));

        // Restoring note, contact, and document leaves blob intact
        restoreFromTrash(db as never, 'note', note.id);
        restoreFromTrash(db as never, 'contact', contact.id);
        restoreFromTrash(db as never, 'document', document.id);
        await access(blobPath);

        // Soft-delete again, purge document, and verify physical disk object file is deleted
        storage.softDeleteDocument(document.id);
        await purgeFromTrash(db as never, storage, 'document', document.id);
        await assert.rejects(() => access(blobPath));

        // Soft-delete subtask tree & project, then emptyTrash safely bypasses tasks.parent_id RESTRICT
        const p3 = workspace.createProject({ name: 'Disposable Project', type: 'ongoing' });
        const rootTask = workspace.createTask({ projectId: p3.id, title: 'Root' });
        workspace.createTask({ projectId: p3.id, parentId: rootTask.id, title: 'Subtask' });
        workspace.removeProject(p3.id);
        const emptied = await emptyWorkspaceTrash(db as never, storage);
        assert.ok(emptied.purgedCount >= 1);
        assert.equal(listTrashPage(db as never).total, 0);
    } finally {
        db.close();
        await rm(root, { recursive: true, force: true });
    }
});
