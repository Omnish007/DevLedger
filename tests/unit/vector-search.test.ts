import assert from 'node:assert/strict';
import test from 'node:test';
import {
    convexCombinationFusion,
    cosineSimilarity,
    cosineSimilarityInt8,
    diversifyByTitleStem,
    nearbyBucketValues,
    orderForLostInMiddle,
    pruneByScoreGap,
    quantizeInt8Vector,
    reciprocalRankFusion,
    splitIntoChunks,
} from '../../src/domain/vector-search.ts';

test('chunks long text with overlap while keeping small text intact', () => {
    const short = 'A small technical decision.';
    assert.deepEqual(splitIntoChunks(short), [short]);
    const words = Array.from({ length: 1_000 }, (_, index) => `word${index}`);
    const chunks = splitIntoChunks(words.join(' '), 400, 60);
    assert.equal(chunks.length, 3);
    assert.equal(chunks[0]!.split(/\s+/).length, 400);
    assert.ok(chunks[1]!.split(/\s+/).length >= 300);
    assert.ok(
        chunks[0]!
            .split(/\s+/)
            .slice(-60)
            .every((word, index) => word === chunks[1]!.split(/\s+/)[index]),
    );
});

test('cosine similarity handles matching, orthogonal and invalid vectors', () => {
    assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
    assert.equal(cosineSimilarity([1], [1, 0]), Number.NEGATIVE_INFINITY);
    assert.equal(cosineSimilarity([0, 0], [1, 0]), Number.NEGATIVE_INFINITY);
});

test('reciprocal rank fusion combines lexical and semantic lists without duplicates', () => {
    const lexical = [
        { id: 'a', type: 'note' },
        { id: 'b', type: 'task' },
    ];
    const semantic = [
        { id: 'b', type: 'task' },
        { id: 'c', type: 'document' },
    ];
    const fused = reciprocalRankFusion([lexical, semantic]);
    assert.deepEqual(
        fused.map((item) => `${item.result.type}:${item.result.id}`),
        ['task:b', 'note:a', 'document:c'],
    );
    assert.ok(fused[0]!.score > fused[1]!.score);
});

test('semantic candidate expression quotes user text and deduplicates terms', async () => {
    const { semanticCandidateExpression } = await import('../../src/domain/vector-search.ts');
    assert.equal(semanticCandidateExpression('SQLite FTS5 sqlite "OR"'), '"sqlite" OR "fts5" OR "or"');
    assert.equal(semanticCandidateExpression('x! * $bad'), '"bad"');
});

test('semantic candidate IDs merge in order without duplicates', async () => {
    const { mergeCandidateIds } = await import('../../src/domain/vector-search.ts');
    assert.deepEqual(mergeCandidateIds(['a', 'b'], ['b', 'c'], ['a', 'd']), ['a', 'b', 'c', 'd']);
});

test('vector locality-sensitive buckets are stable and have a bounded neighborhood', async () => {
    const { vectorBandBuckets, nearbyBucketValues } = await import('../../src/domain/vector-search.ts');
    const vector = [1, 0, -0.5, 0.25];
    assert.deepEqual(vectorBandBuckets(vector), vectorBandBuckets(vector));
    const buckets = vectorBandBuckets(vector);
    assert.equal(buckets.length, 3);
    assert.ok(buckets.every((bucket) => bucket >= 0 && bucket <= 0xffff));
    assert.equal(nearbyBucketValues(buckets[0]!, 2).length, 137);
    assert.ok(nearbyBucketValues(buckets[0]!, 2).includes(buckets[0]!));
});

test('splitIntoChunks enforces character cap for dense text without whitespace overflow', () => {
    const denseTokens = Array.from({ length: 120 }, (_, i) => `tok${i}_0123456789_abcdef`).join(' ');
    const chunks = splitIntoChunks(denseTokens, 400, 20, 800);
    assert.ok(chunks.length >= 4, `Expected >= 4 chunks, got ${chunks.length}`);
    assert.ok(chunks.every((chunk) => chunk.length <= 800));
    assert.ok(chunks.at(-1)!.includes('tok119_0123456789_abcdef'));
});

test('weighted reciprocal rank fusion and Lost-in-the-Middle ordering preserve diversity', () => {
    const a = { id: '1', type: 'note', title: '[Jan 2025] Sprint Sync: Foo' };
    const b = { id: '2', type: 'note', title: '[Feb 2025] Sprint Sync: Foo' };
    const c = { id: '3', type: 'note', title: '[Mar 2025] Sprint Sync: Foo' };
    const d = { id: '4', type: 'document', title: 'ADR-014 Architecture' };
    const diverse = diversifyByTitleStem([a, b, c, d], 3, 2);
    assert.deepEqual(
        diverse.map((x) => x.id),
        ['1', '2', '4'],
    );
    const ordered = orderForLostInMiddle([
        { id: 'r1' },
        { id: 'r2' },
        { id: 'r3' },
        { id: 'r4' },
        { id: 'r5' },
    ]);
    assert.deepEqual(
        ordered.map((x) => x.id),
        ['r1', 'r3', 'r5', 'r4', 'r2'],
    );
    const weighted = reciprocalRankFusion(
        [
            [a, d],
            [d, b],
        ],
        60,
        [1.0, 1.5],
    );
    assert.equal(weighted[0]!.result.id, '4');
});

test('splitIntoChunks preserves column headers when chunking CSV tables', () => {
    const csv = [
        'endpoint,tps,p99_ms',
        'POST /v1/payments,4200,38.1',
        'POST /v1/refunds,850,29.4',
        'GET /v1/ledger/balance,6100,14.2',
    ].join('\n');
    const chunks = splitIntoChunks(csv, 400, 20, 1500);
    assert.equal(chunks.length, 1);
    assert.match(chunks[0]!, /endpoint: POST \/v1\/payments \| tps: 4200 \| p99_ms: 38\.1/);
    assert.match(chunks[0]!, /endpoint: POST \/v1\/refunds \| tps: 850 \| p99_ms: 29\.4/);
});

test('Int8 SQ8 quantization preserves cosine similarity ranking closely', () => {
    const query = [0.82, 0.31, -0.44, 0.19, 0.05];
    const closeDoc = [0.8, 0.35, -0.41, 0.2, 0.04];
    const farDoc = [-0.5, 0.7, 0.4, -0.2, 0.1];
    const qClose = quantizeInt8Vector(closeDoc);
    const qFar = quantizeInt8Vector(farDoc);
    const queryNorm = Math.hypot(...query);
    const sClose = cosineSimilarityInt8(query, queryNorm, qClose.bytes, qClose.norm);
    const sFar = cosineSimilarityInt8(query, queryNorm, qFar.bytes, qFar.norm);
    assert.ok(Math.abs(sClose - cosineSimilarity(query, closeDoc)) < 0.01);
    assert.ok(sClose > 0.98 && sFar < 0.1);
});

test('convexCombinationFusion and pruneByScoreGap boost project matches and drop distractors', () => {
    const n1 = { id: 'n1', type: 'note', title: 'Primary Postmortem', projectId: 'p-aether' };
    const n2 = { id: 'n2', type: 'note', title: 'Weak Distractor', projectId: 'p-other' };
    const fused = convexCombinationFusion(
        [
            { result: n1, score: 1000 },
            { result: n2, score: 180 },
        ],
        [
            { result: n1, score: 0.84 },
            { result: n2, score: 0.56 },
        ],
        { alpha: 0.65, boostedProjectIds: new Set(['p-aether']), projectBoost: 0.16 },
    );
    assert.equal(fused[0]!.result.id, 'n1');
    assert.ok(fused[0]!.score > fused[1]!.score * 2);
    const kept = pruneByScoreGap(fused, 8, 0.52);
    assert.deepEqual(
        kept.map((x) => x.id),
        ['n1'],
    );
});

test('splitIntoChunks terminates when overlap plus an oversized token exceeds maxChars and nearbyBucketValues honors distance 0', () => {
    const input = `${'a'.repeat(1_000)} ${'b'.repeat(2_300)} tail`;
    const chunks = splitIntoChunks(input, 400, 60, 3_200);
    assert.ok(chunks.length >= 2);
    assert.ok(chunks.every((chunk) => chunk.length <= 3_200));
    assert.deepEqual(nearbyBucketValues(42, 0), [42]);
});
