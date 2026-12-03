import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BUILTIN_NOTE_TEMPLATES } from '../../src/domain/note-templates.ts';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import {
    createCustomNoteTemplate,
    deleteCustomNoteTemplate,
    listAllNoteTemplates,
    updateCustomNoteTemplate,
} from '../../src/main/services/workspace/templates.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

function createDb(): DatabaseSync {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);
    return db;
}

test('note templates service lists 6 built-ins and supports custom CRUD in Settings', () => {
    const db = createDb();
    try {
        const initial = listAllNoteTemplates(db as never);
        assert.equal(initial.length, BUILTIN_NOTE_TEMPLATES.length);
        assert.ok(initial.every((t) => t.builtIn));

        const created = createCustomNoteTemplate(db as never, {
            name: 'Service Runbook',
            category: 'Operations',
            description: 'Production deployment & rollback steps',
            contentMarkdown: '## Pre-flight\n\n- [ ] Check health endpoint',
        });
        assert.equal(created.builtIn, false);
        assert.equal(created.name, 'Service Runbook');

        const afterCreate = listAllNoteTemplates(db as never);
        assert.equal(afterCreate.length, BUILTIN_NOTE_TEMPLATES.length + 1);
        assert.equal(afterCreate.find((t) => t.id === created.id)?.name, 'Service Runbook');

        const updated = updateCustomNoteTemplate(db as never, created.id, {
            name: 'Service Runbook v2',
            category: 'SRE',
            description: 'Updated steps',
            contentMarkdown: '## Verification\n\n- [ ] Smoke test',
        });
        assert.equal(updated.name, 'Service Runbook v2');
        assert.equal(updated.category, 'SRE');

        assert.throws(
            () => updateCustomNoteTemplate(db as never, 'builtin:adr', { name: 'Hacked' }),
            /built-in/i,
        );
        assert.throws(() => deleteCustomNoteTemplate(db as never, 'builtin:adr'), /built-in/i);

        deleteCustomNoteTemplate(db as never, created.id);
        const afterDelete = listAllNoteTemplates(db as never);
        assert.equal(afterDelete.length, BUILTIN_NOTE_TEMPLATES.length);
    } finally {
        db.close();
    }
});
