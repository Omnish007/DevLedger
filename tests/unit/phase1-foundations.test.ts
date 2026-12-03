import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BUILTIN_NOTE_TEMPLATES, mergeNoteTemplates } from '../../src/domain/note-templates.ts';
import {
    extractMentionRefsFromHtml,
    parseEntityMentionMarkdownLink,
    serializeEntityMentionMarkdown,
} from '../../src/domain/entity-mentions.ts';
import {
    SECRET_BLOCK_PLACEHOLDER,
    sanitizeNoteMarkdownForDefaultExport,
    stripProtectedBlocksForProcessing,
} from '../../src/domain/note-content-policy.ts';
import { stripHtmlToPlainText } from '../../src/domain/html-text.ts';
import { layoutProjectKnowledgeGraph } from '../../src/domain/knowledge-graph-layout.ts';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from '../../src/main/database/schema.ts';

test('builtin note template registry provides all six core developer templates', () => {
    const names = BUILTIN_NOTE_TEMPLATES.map((template) => template.name);
    for (const expected of [
        'Architecture Decision Record (ADR)',
        'Request for Comments (RFC)',
        'Bug Report',
        'Incident Postmortem',
        'Standup',
        'PR Review',
    ]) {
        assert.ok(names.includes(expected), `Missing built-in template: ${expected}`);
    }
    const merged = mergeNoteTemplates([
        {
            id: 'custom-1',
            name: 'Custom Runbook',
            category: 'Custom',
            description: 'Custom',
            contentMarkdown: '## Steps\n\n- [ ] Verify',
            builtIn: false,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
        },
    ]);
    assert.equal(merged.length, BUILTIN_NOTE_TEMPLATES.length + 1);
});

test('entity mention HTML extraction ignores plain @text and deduplicates valid UUID mentions', () => {
    const noteId = '11111111-1111-4111-8111-111111111111';
    const taskId = '22222222-2222-4222-8222-222222222222';
    const contactId = '33333333-3333-4333-8333-333333333333';
    const html = `
      <p>Plain @user text should not link.</p>
      <p><a data-type="mention" data-entity-type="note" data-id="${noteId}">@Arch Note</a></p>
      <p><a data-type="mention" data-entity-type="note" data-id="${noteId}">@Arch Note</a></p>
      <p><a data-type="mention" data-entity-type="task" data-id="${taskId}">@Fix API</a></p>
      <p><a data-type="mention" data-contact-id="${contactId}">@Alex</a></p>
      <p><a data-type="mention" data-entity-type="task" data-id="not-a-uuid">@Invalid</a></p>
    `;
    assert.deepEqual(extractMentionRefsFromHtml(html), [
        { entityType: 'note', id: noteId },
        { entityType: 'task', id: taskId },
        { entityType: 'contact', id: contactId },
    ]);

    const taskMd = serializeEntityMentionMarkdown({ entityType: 'task', id: taskId, label: 'Fix API' });
    assert.equal(taskMd, `[@Fix API](devledger-ref:task:${taskId})`);
    assert.deepEqual(parseEntityMentionMarkdownLink(`devledger-ref:task:${taskId}`, '@Fix API'), {
        entityType: 'task',
        id: taskId,
        label: 'Fix API',
    });
});

test('note content policy strips inline secret blocks from plain text and default markdown exports', () => {
    const html =
        '<p>Deploy steps</p><div data-type="secret-block" data-secret-id="abc" data-label="Prod env">SUPER_SECRET_TOKEN=12345</div><p>Restart service</p>';
    const processed = stripProtectedBlocksForProcessing(html);
    assert.ok(!processed.includes('SUPER_SECRET_TOKEN'));
    const plain = stripHtmlToPlainText(html);
    assert.equal(plain, 'Deploy steps Restart service');

    const md = 'Steps\n\n[Encrypted Secret Block: Prod](devledger-secret:abc)\n\nDone';
    assert.equal(sanitizeNoteMarkdownForDefaultExport(md), `Steps\n\n${SECRET_BLOCK_PLACEHOLDER}\n\nDone`);
});

test('knowledge graph layout produces finite coordinates deterministically', () => {
    const nodes = [
        {
            key: 'project:p1',
            id: 'p1',
            type: 'project' as const,
            title: 'Core',
            subtitle: 'active',
            projectId: 'p1',
        },
        { key: 'note:n1', id: 'n1', type: 'note' as const, title: 'ADR', subtitle: 'Note', projectId: 'p1' },
        { key: 'task:t1', id: 't1', type: 'task' as const, title: 'Ship', subtitle: 'open', projectId: 'p1' },
    ];
    const edges = [
        {
            id: 'e1',
            sourceKey: 'project:p1',
            targetKey: 'note:n1',
            relationship: 'contains',
            kind: 'hierarchy' as const,
        },
        {
            id: 'e2',
            sourceKey: 'note:n1',
            targetKey: 'task:t1',
            relationship: 'action-item',
            kind: 'link' as const,
        },
    ];
    const laidOut = layoutProjectKnowledgeGraph(nodes, edges, 800, 600);
    assert.equal(laidOut.length, 3);
    for (const node of laidOut) {
        assert.ok(Number.isFinite(node.x) && Number.isFinite(node.y));
    }
    assert.equal(laidOut[0]!.x, 400);
    assert.equal(laidOut[0]!.y, 300);
});

test('migration v21-v25 backfills pre-existing soft-deleted rows into entity_trash without loss', () => {
    const db = new DatabaseSync(':memory:');
    try {
        db.exec('PRAGMA foreign_keys = ON');
        for (const migration of MIGRATIONS.filter((m) => m.version <= 20)) {
            db.exec(migration.sql);
            db.exec(`PRAGMA user_version = ${migration.version}`);
        }
        const now = new Date().toISOString();
        db.prepare(
            "INSERT INTO projects (id, name, description, type, created_at, updated_at) VALUES ('p1', 'Alpha', '', 'greenfield', ?, ?)",
        ).run(now, now);
        db.prepare(
            "INSERT INTO notes (id, project_id, title, content, created_at, updated_at, deleted_at) VALUES ('n-del', 'p1', 'Deleted Note', 'body', ?, ?, ?)",
        ).run(now, now, now);

        for (const migration of MIGRATIONS.filter((m) => m.version > 20)) {
            db.exec(migration.sql);
            db.exec(`PRAGMA user_version = ${migration.version}`);
        }
        assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, CURRENT_SCHEMA_VERSION);
        const trashed = db
            .prepare(
                "SELECT entity_type, entity_id, snapshot_json FROM entity_trash WHERE entity_id = 'n-del'",
            )
            .get() as { entity_type: string; entity_id: string; snapshot_json: string } | undefined;
        assert.equal(trashed?.entity_type, 'note');
        assert.ok(trashed?.snapshot_json.includes('Deleted Note'));
    } finally {
        db.close();
    }
});
