import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase } from '../src/main/database/connection.ts';
import { OllamaService } from '../src/main/services/ollama.ts';
import { WorkspaceService } from '../src/main/services/workspace.ts';
import { resolveWorkspaceDatabasePath } from '../src/main/workspace-database-startup-core.ts';

function getDataDir(): string {
    const idx = process.argv.indexOf('--data-dir');
    if (idx !== -1 && process.argv[idx + 1]) return resolve(process.argv[idx + 1]!);
    return join(homedir(), '.config', 'devledger-desktop');
}

async function main(): Promise<void> {
    const dbPath = resolveWorkspaceDatabasePath(getDataDir());
    console.log(`[Verify] Opening seeded workspace: ${dbPath}`);
    const db = openDatabase(dbPath);
    const workspace = new WorkspaceService(db);
    const ollama = new OllamaService(db);

    const status = await ollama.status();
    console.log(
        `[Verify] Ollama status: available=${status.available}, models=[${status.models.join(', ')}]`,
    );
    assert.equal(status.available, true, 'Ollama must be available');

    // 1. Lexical + Structured Filter Searches
    console.log('\n--- 1. Lexical & Structured Filter Searches ---');
    const lexicalCases: Array<{ label: string; query: string; minResults: number; expectedMatch?: RegExp }> =
        [
            { label: 'Project + tag filter', query: 'p:"AetherPay Gateway" #security', minResults: 2 },
            { label: 'Blocked tasks', query: 'is:blocked', minResults: 2, expectedMatch: /rotation|tax/i },
            { label: '2025-only notes', query: 'type:note before:2026-01-01', minResults: 5 },
            { label: '2026-only incidents', query: '#incident after:2026-01-01', minResults: 2 },
            {
                label: 'CSV document filter',
                query: 'type:csv latency',
                minResults: 1,
                expectedMatch: /Load Test/i,
            },
            {
                label: 'Contact search',
                query: 'type:contact Adyen',
                minResults: 1,
                expectedMatch: /Lucas Meyer/i,
            },
        ];

    for (const tc of lexicalCases) {
        const hits = workspace.search({ query: tc.query, limit: 20 });
        console.log(
            `  [FTS] ${tc.label} ("${tc.query}") -> ${hits.length} hits (top: ${hits[0]?.title ?? 'none'})`,
        );
        assert.ok(hits.length >= tc.minResults, `Expected >= ${tc.minResults} hits for ${tc.label}`);
        if (tc.expectedMatch) {
            assert.ok(
                hits.some((h) => tc.expectedMatch!.test(h.title) || tc.expectedMatch!.test(h.excerpt)),
                `Expected match ${tc.expectedMatch} for ${tc.label}`,
            );
        }
    }

    // 2. Semantic Search (conceptual queries without exact title keywords)
    console.log('\n--- 2. Semantic Search (embeddinggemma-2:270m) ---');
    const semanticCases: Array<{ label: string; query: string; expectedTitleOrSnippet: RegExp }> = [
        {
            label: 'Duplicate payment prevention',
            query: 'preventing duplicate credit card charges when cellular network retries',
            expectedTitleOrSnippet: /idempotency/i,
        },
        {
            label: 'Cloud warehouse cost savings',
            query: 'cutting monthly analytics database bill by moving off Redshift',
            expectedTitleOrSnippet: /Redshift|Nimbus|Iceberg/i,
        },
        {
            label: 'Kernel slab memory leak',
            query: 'Linux kernel memory growth from short-lived microVM network namespaces',
            expectedTitleOrSnippet: /eBPF|slab|cilium/i,
        },
        {
            label: 'SAML XML attack & hardware keys',
            query: 'protecting single sign-on against XML signature wrapping and FIDO2 passkeys',
            expectedTitleOrSnippet: /SAML|WebAuthn|Passkey/i,
        },
        {
            label: 'POS Bluetooth printer issue',
            query: 'Star thermal receipt printer disconnecting during idle hours in retail store',
            expectedTitleOrSnippet: /TSP143III|Bluetooth|Austin|ESC\/POS/i,
        },
        {
            label: 'Scoped semantic search (AetherPay + #performance)',
            query: 'p:"AetherPay Gateway" #performance high throughput TPS latency',
            expectedTitleOrSnippet: /Load Test|4,200|PgBouncer|Idempotency/i,
        },
    ];

    for (const tc of semanticCases) {
        const hits = await ollama.semanticSearch(tc.query);
        console.log(
            `  [SEM] ${tc.label}\n        query: "${tc.query}"\n        hits: ${hits.length} | top1: "${hits[0]?.title}" (${hits[0]?.type}) | top2: "${hits[1]?.title ?? '-'}"`,
        );
        assert.ok(hits.length > 0, `Expected semantic hits for ${tc.label}`);
        const top3 = hits.slice(0, 3);
        assert.ok(
            top3.some(
                (h) => tc.expectedTitleOrSnippet.test(h.title) || tc.expectedTitleOrSnippet.test(h.excerpt),
            ),
            `Expected top 3 semantic results to match ${tc.expectedTitleOrSnippet} for ${tc.label}`,
        );
    }

    // 3. Hybrid Search (RRF)
    console.log('\n--- 3. Hybrid Search (Lexical + Semantic RRF) ---');
    const hybridHits = await ollama.hybridSearch('webhook timeout circuit breaker retry storm');
    console.log(
        `  [HYB] "webhook timeout circuit breaker retry storm" -> ${hybridHits.length} hits | top1: "${hybridHits[0]?.title}"`,
    );
    assert.ok(hybridHits.length >= 2);

    // 4. AI Summaries (gemma3:1b)
    console.log('\n--- 4. AI Summaries (gemma3:1b) ---');
    const summaryQueries = [
        'What caused the Nov 2025 webhook retry storm and what was fixed?',
        'What is blocking HMAC secret rotation in AetherPay?',
        'How much money did migrating from Redshift to Nimbus Lakehouse save?',
    ];

    for (const q of summaryQueries) {
        const t0 = Date.now();
        const res = await ollama.summarize(q);
        const ms = Date.now() - t0;
        console.log(`\n  [AI] Query: "${q}"`);
        console.log(
            `       Model: ${res.model} | Cached: ${res.cached} | Time: ${ms}ms | Citations: ${res.citations.length}`,
        );
        console.log(`       Summary: ${res.summary}`);
        assert.ok(res.summary.length > 20, 'Summary should be substantive');
        assert.ok(res.citations.length >= 1, 'Summary must have at least 1 citation');
    }

    // Verify cache hit on first query
    const cachedRes = await ollama.summarize(summaryQueries[0]!);
    console.log(`\n  [AI Cache] Repeat query cached=${cachedRes.cached}`);
    assert.equal(cachedRes.cached, true, 'Repeat summary query should hit ai_summary_cache');

    db.close();
    console.log('\n[Verify] All semantic search, hybrid search, filter, and AI summary checks PASSED!');
}

main().catch((err) => {
    console.error('[Verify] Failed:', err);
    process.exit(1);
});
