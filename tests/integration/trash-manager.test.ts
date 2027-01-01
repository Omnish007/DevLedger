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
        workspace.removeProject(p1.id, 'cascade'); // Also cascades remaining parentTask cleanly

        const allTrash = listTrashPage(db as never, { limit: 50, offset: 0 });
        assert.equal(allTrash.total, 6);
        assert.ok(allTrash.items.some((i) => i.entityId === parentTask.id && i.parentDeleted));

        const trashedChild = allTrash.items.find((i) => i.entityId === childTask.id);
        assert.equal(trashedChild?.parentDeleted, true);

        // Restoring childTask fails without an active target project while p1 is still in Trash
        assert.throws(() => restoreFromTrash(db as never, 'task', childTask.id), /project is in Trash/i);

        // Restoring childTask into replacement active project p2 clears broken parent_id & succeeds
        restoreFromTrash(db as never, 'task', childTask.id, p2.id);
        const restoredTask = workspace.getTaskById(childTask.id);
        assert.equal(restoredTask?.projectId, p2.id);
        assert.equal(restoredTask?.parentId, null);

        // Restoring a trashed task with null targetProjectId detaches it cleanly
        workspace.removeTask(childTask.id);
        restoreFromTrash(db as never, 'task', childTask.id, null);
        assert.equal(workspace.getTaskById(childTask.id)?.projectId, null);
        workspace.updateTask(childTask.id, { projectId: p2.id });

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

test('removeProject supports detach (keep items without project) and cascade (trash and restore together)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'devledger-project-delete-test-'));
    const { db, workspace } = setup();
    try {
        const storage = new DocumentStorageService(db as never, join(root, 'data'));

        // Seed an Inbox folder with the same name as a project folder to verify collision-safe rename
        const now = new Date().toISOString();
        db.prepare(
            `INSERT INTO note_folders (id, project_id, parent_id, name, sort_order, created_at, updated_at)
             VALUES ('inbox-meetings', NULL, NULL, 'Meetings', 0, ?, ?)`,
        ).run(now, now);

        const pDetach = workspace.createProject({ name: 'Sunset Client', type: 'ongoing' });
        db.prepare(
            `INSERT INTO note_folders (id, project_id, parent_id, name, sort_order, created_at, updated_at)
             VALUES ('proj-meetings', ?, NULL, 'Meetings', 0, ?, ?)`,
        ).run(pDetach.id, now, now);
        const dTask = workspace.createTask({ projectId: pDetach.id, title: 'Ship final invoice' });
        const dSubtask = workspace.createTask({
            projectId: pDetach.id,
            parentId: dTask.id,
            title: 'Send receipt',
        });
        const dNote = workspace.createNote({
            projectId: pDetach.id,
            folderId: 'proj-meetings',
            title: 'Handoff notes',
            content: '<p>Credentials rotated</p>',
        });
        const srcA = join(root, 'handoff.txt');
        await writeFile(srcA, 'Handoff checklist');
        const { document: dDoc } = await storage.importFromPath(srcA, pDetach.id, false);

        const detachRes = workspace.removeProject(pDetach.id, 'detach');
        assert.equal(detachRes.mode, 'detach');
        assert.equal(detachRes.detachedTasks, 2);
        assert.equal(detachRes.detachedNotes, 1);
        assert.equal(detachRes.detachedDocuments, 1);
        assert.equal(detachRes.detachedFolders, 1);
        assert.equal(workspace.getProjectById(pDetach.id), null);
        assert.equal(workspace.getTaskById(dTask.id)?.projectId, null);
        assert.equal(workspace.getTaskById(dSubtask.id)?.parentId, dTask.id);
        assert.equal(workspace.getNoteById(dNote.id).projectId, null);
        assert.equal(workspace.getNoteById(dNote.id).folderId, 'proj-meetings');
        const renamedFolder = db
            .prepare('SELECT project_id, name FROM note_folders WHERE id = ?')
            .get('proj-meetings') as { project_id: string | null; name: string };
        assert.equal(renamedFolder.project_id, null);
        assert.match(renamedFolder.name, /Meetings \(Sunset Client\)/);
        const dDocRow = db.prepare('SELECT project_id FROM documents WHERE id = ?').get(dDoc.id) as {
            project_id: string | null;
        };
        assert.equal(dDocRow.project_id, null);

        // Task stays searchable with empty project_id in FTS5
        const ftsHit = db
            .prepare(`SELECT task_id FROM task_search WHERE task_search MATCH ?`)
            .get('"invoice"') as { task_id: string } | undefined;
        assert.equal(ftsHit?.task_id, dTask.id);

        // Purging the detached project must keep all unassigned items intact
        await purgeFromTrash(db as never, storage, 'project', pDetach.id);
        assert.ok(workspace.getTaskById(dTask.id));
        assert.ok(workspace.getNoteById(dNote.id));
        assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);

        // Cascade delete moves tasks, unlocked notes, docs, and folders to Trash, then restores together
        const pCascade = workspace.createProject({ name: 'Archive Me', type: 'greenfield' });
        const cTask = workspace.createTask({ projectId: pCascade.id, title: 'Cascade task' });
        const cNote = workspace.createNote({
            projectId: pCascade.id,
            title: 'Cascade note',
            content: '<p>Inside project</p>',
        });
        const srcB = join(root, 'spec.txt');
        await writeFile(srcB, 'Spec body');
        const { document: cDoc } = await storage.importFromPath(srcB, pCascade.id, false);
        db.prepare(
            `INSERT INTO note_folders (id, project_id, parent_id, name, sort_order, created_at, updated_at)
             VALUES ('cascade-folder', ?, NULL, 'ADRs', 0, ?, ?)`,
        ).run(pCascade.id, now, now);

        const cascadeRes = workspace.removeProject(pCascade.id, 'cascade');
        assert.equal(cascadeRes.deletedTasks, 1);
        assert.equal(cascadeRes.deletedNotes, 1);
        assert.equal(cascadeRes.deletedDocuments, 1);
        assert.equal(cascadeRes.deletedFolders, 1);
        assert.equal(workspace.getTaskById(cTask.id), null);
        assert.throws(() => workspace.getNoteById(cNote.id));
        assert.equal(
            (
                db.prepare('SELECT deleted_at FROM note_folders WHERE id = ?').get('cascade-folder') as {
                    deleted_at: string | null;
                }
            ).deleted_at !== null,
            true,
        );

        // Restore project brings back tasks, notes, documents, and folders together
        restoreFromTrash(db as never, 'project', pCascade.id);
        assert.ok(workspace.getProjectById(pCascade.id));
        assert.equal(workspace.getTaskById(cTask.id)?.projectId, pCascade.id);
        assert.equal(workspace.getNoteById(cNote.id).projectId, pCascade.id);
        assert.equal(
            (
                db.prepare('SELECT deleted_at FROM documents WHERE id = ?').get(cDoc.id) as {
                    deleted_at: string | null;
                }
            ).deleted_at,
            null,
        );
        assert.equal(
            (
                db.prepare('SELECT deleted_at FROM note_folders WHERE id = ?').get('cascade-folder') as {
                    deleted_at: string | null;
                }
            ).deleted_at,
            null,
        );
        assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
    } finally {
        db.close();
        await rm(root, { recursive: true, force: true });
    }
});
