import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDatabaseIntegrity, openDatabase } from '../../src/main/database/connection.ts';
import { repairCorruptedFtsIndexes } from '../../src/main/database/fts-repair.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { getWorkDigest } from '../../src/main/services/workspace/digests.ts';
import { createNoteFolder } from '../../src/main/services/workspace/note-folders.ts';

test('FTS5 v2 delivers accurate all-time recall, zero HTML noise, stemming, typos, blockers, and IST digest', () => {
    const dir = mkdtempSync(join(tmpdir(), 'devledger-fts-v2-'));
    const db = openDatabase(join(dir, 'test.sqlite'));
    try {
        const ws = new WorkspaceService(db);
        const ops = new WorkspaceOperationsService(db);
        const stayluxe = ws.createProject({
            name: 'StayLuxe Platform',
            description: 'B2B hospitality portal',
            type: 'ongoing',
            slug: 'stayluxe',
            aliases: ['SL'],
        });
        const adrFolder = createNoteFolder(db, { projectId: stayluxe.id, name: 'ADRs' });

        // Old Day-1 decision note with HTML markup + Memory Card
        const dayOneNote = ws.createNote({
            projectId: stayluxe.id,
            folderId: adrFolder.id,
            title: 'ADR-001: Onboarding Hold',
            content:
                '<div class="prose"><strong>Legal</strong> asked to keep B2B account activation on hold pending GST/KYC verification. Handler: getCustomerStatusPending. Error code error:502 seen in staging.</div>',
            aiSummary: 'Registered customers remain pending until Legal completes GST verification.',
            aiKeyFacts: ['Do NOT auto-activate B2B accounts without manual admin toggle.'],
            aiSearchTerms: ['register customer', 'customer status', 'pending approval', 'KYC'],
            lifecycleStatus: 'accepted',
        });
        // Backdate note to 6 months ago
        db.prepare('UPDATE notes SET created_at = ?, updated_at = ? WHERE id = ?').run(
            '2026-06-01T10:00:00.000Z',
            '2026-06-01T10:00:00.000Z',
            dayOneNote.id,
        );

        // Archived note should be hidden by default
        const archivedNote = ws.createNote({
            projectId: stayluxe.id,
            title: 'Legacy register customer draft',
            content: '<p>Obsolete onboarding notes.</p>',
        });
        db.prepare('UPDATE notes SET archived_at = ? WHERE id = ?').run(
            new Date().toISOString(),
            archivedNote.id,
        );

        // Locked note must NEVER appear in search
        const secretNote = ws.createNote({
            projectId: stayluxe.id,
            title: 'Locked register secrets',
            content: 'supersecretregistertoken',
        });
        db.prepare(
            "UPDATE notes SET locked = 1, title = 'Locked note', content = '', encrypted_payload = ?, encryption_meta = ? WHERE id = ?",
        ).run(Buffer.from('ct'), '{}', secretNote.id);

        // 1. All-time recall with Porter stemming + multi-query RRF finds 6-month-old note
        const r = ws.searchV2({
            query: 'why is register customer status pending',
            queries: ['registration approval hold', 'B2B onboarding KYC'],
            projectId: stayluxe.id,
        });
        assert.equal(r.items[0]?.id, dayOneNote.id);
        assert.equal(r.hidden.archived, 1);
        assert.equal(r.hidden.locked, 1);
        assert.ok(!r.items.some((i) => i.id === archivedNote.id));
        assert.ok(!r.items.some((i) => i.id === secretNote.id));

        // 2. Zero HTML false positives
        assert.equal(ws.searchV2({ query: 'strong', projectId: stayluxe.id }).items.length, 0);
        assert.equal(ws.searchV2({ query: 'prose', projectId: stayluxe.id }).items.length, 0);

        // 3. Split camelCase identifier recall
        assert.equal(
            ws.searchV2({ query: 'CustomerStatus', projectId: stayluxe.id }).items[0]?.id,
            dayOneNote.id,
        );

        // 4. Developer colon literal recall (error:502)
        assert.ok(
            ws
                .searchV2({ query: 'error:502', projectId: stayluxe.id })
                .items.some((i) => i.id === dayOneNote.id),
        );

        // 5. Trigram typo/substring recall
        assert.ok(
            ws
                .searchV2({ query: 'verificatio', projectId: stayluxe.id })
                .items.some((i) => i.id === dayOneNote.id),
        );

        // 6. Task blocker reason indexed in task_search FTS5
        const task = ws.createTask({ projectId: stayluxe.id, title: 'Go live webhook' });
        ops.createBlocker(task.id, 'Waiting for StripeProductionWebhookKey rotation', null, null);
        assert.ok(
            ws
                .searchV2({ query: 'StripeProductionWebhookKey', projectId: stayluxe.id })
                .items.some((i) => i.id === task.id),
        );

        // 7. Project FTS5 recall via slug/alias
        assert.equal(ws.searchV2({ query: 'hospitality', types: ['project'] }).items[0]?.id, stayluxe.id);

        // 8. IST midnight digest accuracy
        const istNote = ws.createNote({
            projectId: stayluxe.id,
            title: 'Late night IST fix',
            content: 'Fixed retry.',
        });
        db.prepare('UPDATE notes SET updated_at = ? WHERE id = ?').run(
            '2026-12-27T20:00:00.000Z',
            istNote.id,
        );
        const digest = getWorkDigest(db, {
            projectId: stayluxe.id,
            window: { from: '2026-12-28', to: '2026-12-28' },
            timeZone: 'Asia/Kolkata',
        }) as { notesUpdated: Array<{ id: string }> };
        assert.ok(digest.notesUpdated.some((n) => n.id === istNote.id));
    } finally {
        db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});

test('repairCorruptedFtsIndexes recovers corrupted note_search_trigram without losing data or leaking locked notes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'devledger-fts-repair-'));
    const dbPath = join(dir, 'test.sqlite');
    let db = openDatabase(dbPath);
    try {
        const ws = new WorkspaceService(db);
        const note = ws.createNote({
            title: 'Trigram Recovery Spec',
            content: '<p>UniqueRecoveryNeedle ensures trigram index survives corruption.</p>',
        });
        const lockedNote = ws.createNote({
            title: 'Locked secret note',
            content: '<p>topsecrettrigramtoken</p>',
        });
        db.prepare(
            "UPDATE notes SET locked = 1, title = 'Locked note', content = '', encrypted_payload = ?, encryption_meta = ? WHERE id = ?",
        ).run(Buffer.from('ct'), '{}', lockedNote.id);

        const segRows = db.prepare('SELECT block FROM note_search_trigram_data').all() as Array<{
            block: Buffer;
        }>;
        const targetBlock = segRows.find((row) => row.block.includes(Buffer.from('que')));
        assert.ok(targetBlock, 'Expected indexed trigram segment block');
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.close();

        const raw = readFileSync(dbPath);
        const blockOffset = raw.indexOf(targetBlock.block);
        assert.ok(blockOffset >= 0);
        const termOffset = raw.indexOf(Buffer.from('que'), blockOffset);
        assert.ok(termOffset >= 0);
        raw[termOffset] = 0x7a; // corrupt indexed trigram bytes inside note_search_trigram_data
        writeFileSync(dbPath, raw);

        db = openDatabase(dbPath);
        const before = checkDatabaseIntegrity(db);
        assert.match(before.quickCheck, /fts5:.*note_search_trigram/i);
        assert.equal(before.foreignKeyViolations, 0);

        const repaired = repairCorruptedFtsIndexes(db);
        assert.deepEqual(repaired, ['note_search_trigram']);
        assert.deepEqual(checkDatabaseIntegrity(db), { quickCheck: 'ok', foreignKeyViolations: 0 });
        assert.equal(db.pragma('integrity_check', { simple: true }), 'ok');

        const repairedWs = new WorkspaceService(db);
        assert.ok(repairedWs.searchV2({ query: 'RecoveryNeedl' }).items.some((item) => item.id === note.id));
        assert.equal(repairedWs.searchV2({ query: 'topsecrettrigramtoken' }).items.length, 0);

        // Verify triggers still keep note_search_trigram synced after repair.
        const postNote = repairedWs.createNote({
            title: 'Post-repair note',
            content: '<p>BrandNewPostRepairMarker</p>',
        });
        assert.ok(
            repairedWs.searchV2({ query: 'PostRepairMark' }).items.some((item) => item.id === postNote.id),
        );
    } finally {
        if (db.open) db.close();
        rmSync(dir, { recursive: true, force: true });
    }
});
