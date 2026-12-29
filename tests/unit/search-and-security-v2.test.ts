import test from 'node:test';
import assert from 'node:assert/strict';
import {
    extractNoteOutline,
    extractNoteSection,
    extractSearchIdentifiers,
    fuseByRrf,
    localDayBoundsUtc,
    resolveTimeWindow,
} from '../../src/domain/search-text.ts';
import {
    envToExample,
    findDroppedSecretBlockIds,
    redactPlaintextSecrets,
    scanForPlaintextSecrets,
} from '../../src/domain/secret-scanner.ts';
import { buildLexicalQueryPlan } from '../../src/domain/validation.ts';
import { parseSearchQuery } from '../../src/domain/search-query.ts';

test('extractSearchIdentifiers splits camelCase, snake_case, and kebab-case while preserving originals', () => {
    const out = extractSearchIdentifiers(
        'Check getCustomerStatusPending, user_profile_id, and auth-service.',
    );
    assert.match(out, /getcustomerstatuspending/);
    assert.match(out, /\bcustomer\b/);
    assert.match(out, /\bstatus\b/);
    assert.match(out, /\bprofile\b/);
    assert.match(out, /\bauth\b/);
});

test('fuseByRrf merges multiple ranked lists scale-invariantly and rewards consensus hits', () => {
    const fused = fuseByRrf(
        [
            [
                { key: 'a', item: 'A' },
                { key: 'b', item: 'B' },
            ],
            [
                { key: 'b', item: 'B' },
                { key: 'c', item: 'C' },
            ],
        ],
        { k: 60 },
    );
    assert.equal(fused[0]!.item, 'B');
    assert.equal(fused.length, 3);
});

test('extractNoteOutline and extractNoteSection retrieve bounded headings cleanly', () => {
    const md = '# Overview\nIntro text.\n\n## Decision\nUse Postgres locks.\n\n## Rollout\nGradual ramp.';
    const outline = extractNoteOutline(md);
    assert.deepEqual(
        outline.map((h) => h.text),
        ['Overview', 'Decision', 'Rollout'],
    );
    const sec = extractNoteSection(md, 'decision');
    assert.ok(sec);
    assert.match(sec.text, /Use Postgres locks/);
    assert.doesNotMatch(sec.text, /Gradual ramp/);
});

test('localDayBoundsUtc and resolveTimeWindow respect Asia/Kolkata (+05:30) midnight boundaries', () => {
    const bounds = localDayBoundsUtc('2026-12-28', 'Asia/Kolkata');
    assert.equal(bounds.startIso, '2026-12-27T18:30:00.000Z');
    assert.equal(bounds.endIso, '2026-12-28T18:30:00.000Z');

    // 2026-12-29 01:00 AM IST is still 2026-12-28 19:30 UTC — yesterday must be 2026-12-28 IST!
    const earlyMorningIst = new Date('2026-12-28T19:30:00.000Z');
    const y = resolveTimeWindow('yesterday', 'Asia/Kolkata', earlyMorningIst);
    assert.match(y.label, /2026-12-28/);
});

test('secret scanner detects, redacts, builds .env.example, and guards dropped secret-block nodes', () => {
    const fakeKey = 'sk-proj-1234567890abcdefghijklmnop';
    const findings = scanForPlaintextSecrets(`KEY=${fakeKey}`);
    assert.equal(findings.length, 1);
    const scrubbed = redactPlaintextSecrets(`token=${fakeKey}`);
    assert.equal(scrubbed.redactedCount, 1);
    assert.doesNotMatch(scrubbed.text, /1234567890/);
    assert.equal(
        envToExample('# comment\nDB_URL=postgres://user:pass@host/db\nPORT=5432'),
        '# comment\nDB_URL=\nPORT=',
    );
    const dropped = findDroppedSecretBlockIds(
        '<p>Hi</p><div data-type="secret-block" data-secret-id="sec-1"></div>',
        '<p>Hi edited</p>',
    );
    assert.deepEqual(dropped, ['sec-1']);
    assert.deepEqual(
        findDroppedSecretBlockIds(
            '<div data-type="secret-block" data-secret-id="sec-1"></div>',
            '<p>Removed</p>',
            ['sec-1'],
        ),
        [],
    );
});

test('buildLexicalQueryPlan preserves exact phrases and allows developer colons', () => {
    const parsed = parseSearchQuery('p:StayLuxe "register customer" error:502 folder:ADRs');
    assert.equal(parsed.project, 'StayLuxe');
    assert.equal(parsed.folder, 'ADRs');
    const plan = buildLexicalQueryPlan(parsed.text);
    assert.equal(plan.hasUnknownOperator, false);
    assert.deepEqual(plan.phrases, ['register customer']);
    assert.ok(plan.relaxedFts.length > 0);
});
