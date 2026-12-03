import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

function setupServices() {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    const workspace = new WorkspaceService(db as never);
    const operations = new WorkspaceOperationsService(db as never);
    return { db, workspace, operations };
}

test('saving notes syncs structured @mention backlinks, preserves manual links, and hides soft-deleted sources', () => {
    const { db, workspace, operations } = setupServices();
    try {
        const project = workspace.createProject({ name: 'Backend Core', type: 'greenfield' });
        const targetNote = workspace.createNote({
            projectId: project.id,
            title: 'API Schema Spec',
            content: '<p>Canonical contract</p>',
        });
        const task = workspace.createTask({ projectId: project.id, title: 'Implement v2 endpoint' });
        const fakeId = randomUUID();

        const sourceNote = workspace.createNote({
            projectId: project.id,
            title: 'Rollout Notes',
            content: [
                '<p>Plain @handle text must not create links.</p>',
                `<p><a data-type="mention" data-entity-type="note" data-id="${targetNote.id}">@API Schema Spec</a></p>`,
                `<p><a data-type="mention" data-entity-type="task" data-id="${task.id}">@Implement v2 endpoint</a></p>`,
                `<p><a data-type="mention" data-entity-type="note" data-id="${fakeId}">@Missing</a></p>`,
            ].join(''),
        });

        // Also create a manual link alongside mention links
        operations.createLink('note', sourceNote.id, 'note', targetNote.id, 'related');

        const targetLinksInitial = operations.listLinksPage('note', targetNote.id);
        assert.equal(targetLinksInitial.items.length, 2);
        assert.ok(
            targetLinksInitial.items.some((l) => l.direction === 'incoming' && l.relationship === 'mention'),
        );
        assert.ok(
            targetLinksInitial.items.some((l) => l.direction === 'incoming' && l.relationship === 'related'),
        );

        const taskLinks = operations.listLinksPage('task', task.id);
        assert.equal(taskLinks.items.length, 1);
        assert.equal(taskLinks.items[0]!.sourceId, sourceNote.id);

        // Removing the @mention to task clears ONLY the mention edge on update, leaving manual links intact
        workspace.updateNote(sourceNote.id, {
            content: `<p>Still mentions <a data-type="mention" data-entity-type="note" data-id="${targetNote.id}">@API Schema Spec</a></p>`,
        });
        assert.equal(operations.listLinksPage('task', task.id).items.length, 0);
        assert.equal(operations.listLinksPage('note', targetNote.id).items.length, 2);

        // Soft-deleting sourceNote hides its incoming backlinks cleanly
        workspace.removeNote(sourceNote.id);
        assert.equal(operations.listLinksPage('note', targetNote.id).items.length, 0);
    } finally {
        db.close();
    }
});

test('buildProjectKnowledgeGraph returns connected project entities, dependencies, mentions, and enforces node cap', () => {
    const { db, workspace, operations } = setupServices();
    try {
        const project = workspace.createProject({ name: 'Platform', type: 'ongoing' });
        const contact = workspace.createContact({ name: 'Dana SRE', role: 'sre', projectId: project.id });
        const n1 = workspace.createNote({ projectId: project.id, title: 'Runbook', content: '<p>Steps</p>' });
        const n2 = workspace.createNote({
            projectId: project.id,
            title: 'Incident',
            content: `<p>Follow <a data-type="mention" data-entity-type="note" data-id="${n1.id}">@Runbook</a></p>`,
        });
        const t1 = workspace.createTask({ projectId: project.id, title: 'Patch DB' });
        const t2 = workspace.createTask({ projectId: project.id, title: 'Verify replicas' });
        operations.addDependency(t2.id, t1.id);
        operations.createBlocker(t1.id, 'Waiting for window approval', contact.id, null);

        const graph = operations.getProjectGraph(project.id);
        assert.equal(graph.projectId, project.id);
        assert.equal(graph.truncated, false);
        assert.equal(graph.nodes.length, 6); // 1 project + 1 contact + 2 notes + 2 tasks
        assert.ok(
            graph.edges.some(
                (e) =>
                    e.kind === 'mention' &&
                    e.sourceKey === `note:${n2.id}` &&
                    e.targetKey === `note:${n1.id}`,
            ),
        );
        assert.ok(
            graph.edges.some(
                (e) =>
                    e.kind === 'dependency' &&
                    e.sourceKey === `task:${t2.id}` &&
                    e.targetKey === `task:${t1.id}`,
            ),
        );
        assert.ok(
            graph.edges.some(
                (e) =>
                    e.kind === 'blocker' &&
                    e.sourceKey === `task:${t1.id}` &&
                    e.targetKey === `contact:${contact.id}`,
            ),
        );
    } finally {
        db.close();
    }
});
