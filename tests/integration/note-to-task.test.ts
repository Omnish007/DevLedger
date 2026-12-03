import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

function setup() {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    const workspace = new WorkspaceService(db as never);
    const operations = new WorkspaceOperationsService(db as never);
    return { db, workspace, operations };
}

test('createTaskFromNote atomically creates linked task, stores metadata, and prevents duplicate checklist conversions', () => {
    const { db, workspace, operations } = setup();
    try {
        const project = workspace.createProject({ name: 'Platform API', type: 'greenfield' });
        const note = workspace.createNote({
            projectId: project.id,
            title: 'Sprint Plan',
            content: '<p>Rotate gateway certs before Friday release</p>',
        });

        const first = workspace.createTaskFromNote({
            noteId: note.id,
            projectId: project.id,
            title: 'Rotate gateway certs',
            priority: 'high',
            sourceBlockId: 'chk-item-1',
            sourceSnippet: 'Rotate gateway certs before Friday release',
        });

        assert.equal(first.duplicateOfTaskId, undefined);
        assert.equal(first.task.projectId, project.id);
        assert.equal(first.task.priority, 'high');
        assert.ok(first.task.description.includes('Sprint Plan'));

        const taskLinks = operations.listLinksPage('task', first.task.id);
        assert.equal(taskLinks.items.length, 1);
        assert.equal(taskLinks.items[0]!.direction, 'incoming');
        assert.equal(taskLinks.items[0]!.sourceId, note.id);
        assert.equal(taskLinks.items[0]!.relationship, 'action-item');
        assert.equal(taskLinks.items[0]!.metadata?.['blockId'], 'chk-item-1');

        // Re-converting the same checklist item without allowDuplicate returns the existing task
        const duplicateAttempt = workspace.createTaskFromNote({
            noteId: note.id,
            projectId: project.id,
            title: 'Rotate gateway certs',
            sourceBlockId: 'chk-item-1',
        });
        assert.equal(duplicateAttempt.duplicateOfTaskId, first.task.id);
        assert.equal(duplicateAttempt.task.id, first.task.id);

        // Explicitly allowing duplicate creates a new distinct task
        const forcedCopy = workspace.createTaskFromNote({
            noteId: note.id,
            projectId: project.id,
            title: 'Rotate staging gateway certs',
            sourceBlockId: 'chk-item-1',
            allowDuplicate: true,
        });
        assert.equal(forcedCopy.duplicateOfTaskId, undefined);
        assert.notEqual(forcedCopy.task.id, first.task.id);

        // Rejects locked notes
        db.prepare(
            "UPDATE notes SET locked = 1, encrypted_payload = '{\"v\":2}', title = '', content = '' WHERE id = ?",
        ).run(note.id);
        assert.throws(
            () =>
                workspace.createTaskFromNote({
                    noteId: note.id,
                    projectId: project.id,
                    title: 'Locked note task',
                }),
            /lock/i,
        );
    } finally {
        db.close();
    }
});
