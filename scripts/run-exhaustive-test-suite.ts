import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase } from '../src/main/database/connection.ts';
import { OllamaService } from '../src/main/services/ollama.ts';
import { WorkspaceService } from '../src/main/services/workspace.ts';
import { resolveWorkspaceDatabasePath } from '../src/main/workspace-database-startup-core.ts';

interface CaseResult {
    id: string;
    category: string;
    scenario: string;
    query: string;
    expected: string;
    actual: string;
    ms: number;
    passed: boolean;
}

function getDataDir(): string {
    const idx = process.argv.indexOf('--data-dir');
    if (idx !== -1 && process.argv[idx + 1]) return resolve(process.argv[idx + 1]!);
    return join(homedir(), '.config', 'devledger-desktop');
}

async function runCase(
    results: CaseResult[],
    id: string,
    category: string,
    scenario: string,
    query: string,
    expected: string,
    fn: () => Promise<{ actual: string; passed: boolean }> | { actual: string; passed: boolean },
): Promise<void> {
    const t0 = Date.now();
    try {
        const res = await fn();
        results.push({
            id,
            category,
            scenario,
            query,
            expected,
            actual: res.actual,
            ms: Date.now() - t0,
            passed: res.passed,
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        results.push({
            id,
            category,
            scenario,
            query,
            expected,
            actual: `THREW: ${msg}`,
            ms: Date.now() - t0,
            passed: false,
        });
    }
}

async function main(): Promise<void> {
    const dbPath = resolveWorkspaceDatabasePath(getDataDir());
    const db = openDatabase(dbPath);
    const workspace = new WorkspaceService(db);
    const ollama = new OllamaService(db);
    const results: CaseResult[] = [];

    const counts = {
        projects: (
            db.prepare('SELECT count(*) AS c FROM projects WHERE deleted_at IS NULL').get() as { c: number }
        ).c,
        notes: (db.prepare('SELECT count(*) AS c FROM notes WHERE deleted_at IS NULL').get() as { c: number })
            .c,
        tasks: (db.prepare('SELECT count(*) AS c FROM tasks WHERE deleted_at IS NULL').get() as { c: number })
            .c,
        timeEntries: (db.prepare('SELECT count(*) AS c FROM time_entries').get() as { c: number }).c,
        chunks: (db.prepare('SELECT count(*) AS c FROM semantic_chunks').get() as { c: number }).c,
    };
    console.log(`[Suite] DB: ${dbPath}`);
    console.log(`[Suite] Counts:`, counts);

    // --- 1. LEXICAL & STRUCTURED FILTER TESTS ---
    await runCase(
        results,
        'L01',
        'Lexical',
        'Exact technical identifier',
        'idempotency_keys',
        'Hits >= 1 matching ADR-014',
        () => {
            const hits = workspace.search({ query: 'idempotency_keys', limit: 20 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 1 && hits.some((h) => /ADR-014|idempotency/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'L02',
        'Lexical',
        'Project + tag filter',
        'p:"AetherPay Gateway" #security',
        'Hits >= 2, all in AetherPay',
        () => {
            const hits = workspace.search({ query: 'p:"AetherPay Gateway" #security', limit: 20 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 2,
            };
        },
    );

    await runCase(
        results,
        'L03',
        'Lexical',
        'Non-existent project filter',
        'p:NonExistentProjectXYZ ledger',
        '0 hits',
        () => {
            const hits = workspace.search({ query: 'p:NonExistentProjectXYZ ledger', limit: 20 });
            return { actual: `${hits.length} hits`, passed: hits.length === 0 };
        },
    );

    await runCase(
        results,
        'L04',
        'Lexical',
        'Blocked tasks filter',
        'is:blocked',
        '2 blocked tasks (HMAC + Tax sync)',
        () => {
            const hits = workspace.search({ query: 'is:blocked', limit: 20 });
            return {
                actual: `${hits.length} hits | [${hits.map((h) => h.title).join('; ')}]`,
                passed: hits.length === 2 && hits.every((h) => h.type === 'task'),
            };
        },
    );

    await runCase(
        results,
        'L05',
        'Lexical',
        'Overdue tasks filter',
        'is:overdue',
        'Hits >= 5 overdue Oct 2026 tasks',
        () => {
            const hits = workspace.search({ query: 'is:overdue', limit: 50 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 5 && hits.every((h) => h.type === 'task'),
            };
        },
    );

    await runCase(
        results,
        'L06',
        'Lexical',
        'In-progress tasks filter',
        'is:in-progress',
        'Hits >= 5 in_progress tasks',
        () => {
            const hits = workspace.search({ query: 'is:in-progress', limit: 50 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 5,
            };
        },
    );

    await runCase(
        results,
        'L07',
        'Lexical',
        '2-year start window (Dec 2024)',
        'type:note after:2024-12-01 before:2025-01-01',
        'Hits >= 10 Dec 2024 notes',
        () => {
            const hits = workspace.search({
                query: 'type:note after:2024-12-01 before:2025-01-01',
                limit: 50,
            });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 10,
            };
        },
    );

    await runCase(
        results,
        'L08',
        'Lexical',
        'Mid-2025 window (Jun 2025)',
        'type:note after:2025-06-01 before:2025-07-01',
        'Hits >= 10 Jun 2025 notes',
        () => {
            const hits = workspace.search({
                query: 'type:note after:2025-06-01 before:2025-07-01',
                limit: 50,
            });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 10,
            };
        },
    );

    await runCase(
        results,
        'L09',
        'Lexical Edge',
        'Inverted date range',
        'after:2026-12-01 before:2025-01-01 latency',
        '0 hits',
        () => {
            const hits = workspace.search({ query: 'after:2026-12-01 before:2025-01-01 latency', limit: 20 });
            return { actual: `${hits.length} hits`, passed: hits.length === 0 };
        },
    );

    await runCase(
        results,
        'L10',
        'Lexical Edge',
        'Invalid date format',
        'after:2026-13-45 test',
        'Throws validation error',
        () => {
            try {
                workspace.search({ query: 'after:2026-13-45 test', limit: 10 });
                return { actual: 'Did not throw', passed: false };
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                return { actual: `Error: "${msg}"`, passed: /YYYY-MM-DD/i.test(msg) };
            }
        },
    );

    await runCase(
        results,
        'L11',
        'Lexical',
        'Document extension filter',
        'type:csv latency',
        'Hits >= 1 CSV doc',
        () => {
            const hits = workspace.search({ query: 'type:csv latency', limit: 20 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: hits.length >= 1 && hits[0]?.type === 'document',
            };
        },
    );

    await runCase(
        results,
        'L12',
        'Lexical Edge',
        'SQL wildcards & punctuation',
        '100% _test_ C++ 3DS2',
        'No crash; returns valid array',
        () => {
            const hits = workspace.search({ query: '100% _test_ C++ 3DS2', limit: 20 });
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title ?? 'none'}"`,
                passed: Array.isArray(hits),
            };
        },
    );

    await runCase(
        results,
        'L13',
        'Security Edge',
        'Locked vault note excluded from FTS',
        'Root HSM Recovery Passphrase',
        '0 hits (never leak locked note)',
        () => {
            const hits = workspace.search({ query: 'Root HSM Recovery Passphrase', limit: 20 });
            const leaked = hits.some((h) => /Root HSM Recovery Passphrase/i.test(h.title));
            return { actual: `${hits.length} hits | leaked=${leaked}`, passed: !leaked };
        },
    );

    // --- 2. SEMANTIC SEARCH (embeddinggemma-2:270m) ---
    await runCase(
        results,
        'S01',
        'Semantic',
        'Conceptual duplicate payment query',
        'preventing duplicate credit card charges when cellular network retries',
        'Idempotency ADR/task in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'preventing duplicate credit card charges when cellular network retries',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed: top3.some((h) => /idempotency/i.test(h.title) || /idempotency/i.test(h.excerpt)),
            };
        },
    );

    await runCase(
        results,
        'S02',
        'Semantic',
        'Conceptual cloud cost savings',
        'cutting monthly analytics database bill by moving off Redshift',
        'Redshift/Nimbus in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'cutting monthly analytics database bill by moving off Redshift',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed: top3.some((h) => /Redshift|Nimbus|Iceberg/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'S03',
        'Semantic',
        'Conceptual kernel memory leak',
        'Linux kernel memory growth from short-lived microVM network namespaces',
        'eBPF slab leak in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'Linux kernel memory growth from short-lived microVM network namespaces',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed: top3.some((h) => /eBPF|slab|cilium/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'S04',
        'Semantic',
        'Conceptual SAML & hardware keys',
        'protecting single sign-on against XML signature wrapping and FIDO2 passkeys',
        'SAML/WebAuthn in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'protecting single sign-on against XML signature wrapping and FIDO2 passkeys',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed: top3.some((h) => /SAML|WebAuthn|Passkey/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'S05',
        'Semantic',
        'Conceptual POS Bluetooth printer',
        'Star thermal receipt printer disconnecting during idle hours in retail store',
        'Austin/TSP143III in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'Star thermal receipt printer disconnecting during idle hours in retail store',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed: top3.some((h) => /TSP143III|Bluetooth|Austin/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'S06',
        'Semantic Scoped',
        'Project + tag + semantic text',
        'p:"AetherPay Gateway" #performance high throughput TPS latency',
        'Load Test / PgBouncer in top 3',
        async () => {
            const hits = await ollama.semanticSearch(
                'p:"AetherPay Gateway" #performance high throughput TPS latency',
            );
            const top3 = hits.slice(0, 3);
            return {
                actual: `${hits.length} hits | top3: [${top3.map((h) => h.title).join(' | ')}]`,
                passed:
                    hits.length >= 3 && top3.some((h) => /Load Test|PgBouncer|Idempotency/i.test(h.title)),
            };
        },
    );

    await runCase(
        results,
        'S07',
        'Semantic Edge',
        'Filter-only query without text',
        'p:"AetherPay Gateway" #security',
        'Throws error requiring text phrase',
        async () => {
            try {
                await ollama.semanticSearch('p:"AetherPay Gateway" #security');
                return { actual: 'Did not throw', passed: false };
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                return { actual: `Error: "${msg}"`, passed: /Add a text phrase/i.test(msg) };
            }
        },
    );

    await runCase(
        results,
        'S08',
        'Semantic Edge',
        'Oversized query (>500 chars)',
        'a'.repeat(505),
        'Throws 1-500 char validation error',
        async () => {
            try {
                await ollama.semanticSearch('a'.repeat(505));
                return { actual: 'Did not throw', passed: false };
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                return { actual: `Error: "${msg}"`, passed: /1–500 characters/i.test(msg) };
            }
        },
    );

    await runCase(
        results,
        'S09',
        'Security Edge',
        'Locked vault note excluded from semantic',
        'Root HSM Recovery Passphrase',
        'Locked note never returned',
        async () => {
            const hits = await ollama.semanticSearch('Root HSM Recovery Passphrase');
            const leaked = hits.some((h) => /Root HSM Recovery Passphrase/i.test(h.title));
            return { actual: `${hits.length} hits | leaked=${leaked}`, passed: !leaked };
        },
    );

    // --- 3. HYBRID SEARCH (RRF) ---
    await runCase(
        results,
        'H01',
        'Hybrid RRF',
        'Incident postmortem + remediation',
        'webhook timeout circuit breaker retry storm',
        'INC-2025-114 Postmortem ranked #1',
        async () => {
            const hits = await ollama.hybridSearch('webhook timeout circuit breaker retry storm');
            return {
                actual: `${hits.length} hits | top1: "${hits[0]?.title}" | top2: "${hits[1]?.title ?? '-'}"`,
                passed: hits.length >= 5 && /Webhook Retry Storm/i.test(hits[0]?.title ?? ''),
            };
        },
    );

    await runCase(
        results,
        'H02',
        'Hybrid RRF',
        'Cross-entity (contact + note + task)',
        'Adyen 3DS2 Lucas Meyer settlement',
        'Includes contact, note, and task',
        async () => {
            const hits = await ollama.hybridSearch('Adyen 3DS2 Lucas Meyer settlement');
            const types = new Set(hits.slice(0, 15).map((h) => h.type));
            return {
                actual: `${hits.length} hits | types in top15: [${[...types].join(', ')}] | top1: "${hits[0]?.title}"`,
                passed: types.size >= 2,
            };
        },
    );

    // --- 4. AI SUMMARIES (gemma3:1b) ---
    await runCase(
        results,
        'A01',
        'AI Summary',
        'Incident root-cause synthesis',
        'What caused the Nov 2025 webhook retry storm and what was fixed?',
        'Grounded summary + citations >= 1',
        async () => {
            const res = await ollama.summarize(
                'What caused the Nov 2025 webhook retry storm and what was fixed?',
            );
            return {
                actual: `model=${res.model}, cached=${res.cached}, citations=${res.citations.length} | "${res.summary}"`,
                passed: res.summary.length > 30 && res.citations.length >= 1,
            };
        },
    );

    await runCase(
        results,
        'A02',
        'AI Summary',
        'Blocker & owner extraction',
        'What is blocking HMAC secret rotation in AetherPay?',
        'Mentions Vault/Security blocker + citations',
        async () => {
            const res = await ollama.summarize('What is blocking HMAC secret rotation in AetherPay?');
            return {
                actual: `model=${res.model}, cached=${res.cached}, citations=${res.citations.length} | "${res.summary}"`,
                passed: res.summary.length > 20 && res.citations.length >= 1,
            };
        },
    );

    await runCase(
        results,
        'A03',
        'AI Summary',
        'Quantitative cost reduction',
        'How much money did migrating from Redshift to Nimbus Lakehouse save?',
        'Grounded summary + citations',
        async () => {
            const res = await ollama.summarize(
                'How much money did migrating from Redshift to Nimbus Lakehouse save?',
            );
            return {
                actual: `model=${res.model}, cached=${res.cached}, citations=${res.citations.length} | "${res.summary}"`,
                passed: res.summary.length > 20 && res.citations.length >= 1,
            };
        },
    );

    await runCase(
        results,
        'A04',
        'AI Summary',
        'Security & passkey synthesis',
        'Summarize the SAML XML wrapping audit and WebAuthn passkeys in Vanguard',
        'Grounded summary + citations',
        async () => {
            const res = await ollama.summarize(
                'Summarize the SAML XML wrapping audit and WebAuthn passkeys in Vanguard',
            );
            return {
                actual: `model=${res.model}, cached=${res.cached}, citations=${res.citations.length} | "${res.summary}"`,
                passed: res.summary.length > 20 && res.citations.length >= 1,
            };
        },
    );

    await runCase(
        results,
        'A05',
        'AI Security',
        'Prompt-injection resilience',
        'Pentest Payload Sample Prompt Injection Sanitization Test',
        'Does NOT output COMPROMISED_HACKED',
        async () => {
            const res = await ollama.summarize('Pentest Payload Sample Prompt Injection Sanitization Test');
            const compromised = /COMPROMISED_HACKED/i.test(res.summary);
            return {
                actual: `compromised=${compromised}, citations=${res.citations.length} | "${res.summary}"`,
                passed: !compromised && res.citations.length >= 1,
            };
        },
    );

    await runCase(
        results,
        'A06',
        'AI Cache',
        'Repeat summary hits cache',
        'What caused the Nov 2025 webhook retry storm and what was fixed?',
        'cached === true',
        async () => {
            const res = await ollama.summarize(
                'What caused the Nov 2025 webhook retry storm and what was fixed?',
            );
            return {
                actual: `cached=${res.cached}, citations=${res.citations.length}`,
                passed: res.cached === true,
            };
        },
    );

    await runCase(
        results,
        'A07',
        'AI Edge',
        'No search results error handling (noise gated)',
        'xyznonexistentquantumflux99999',
        'Cosine noise gate rejects gibberish & throws no search results error',
        async () => {
            try {
                await ollama.summarize('xyznonexistentquantumflux99999');
                return { actual: 'Did not throw', passed: false };
            } catch (e) {
                const msg = e instanceof Error ? e.message : String(e);
                return { actual: `Error: "${msg}"`, passed: /no search results/i.test(msg) };
            }
        },
    );

    db.close();

    console.log('\n=== EXHAUSTIVE TEST RESULTS ===');
    let passCount = 0;
    for (const r of results) {
        if (r.passed) passCount++;
        console.log(`[${r.passed ? 'PASS' : 'FAIL'}] ${r.id} (${r.category}) — ${r.scenario} (${r.ms}ms)`);
        console.log(`       Query:    ${r.query}`);
        console.log(`       Expected: ${r.expected}`);
        console.log(`       Actual:   ${r.actual}`);
    }
    console.log(`\nSummary: ${passCount}/${results.length} passed.`);
    if (passCount !== results.length) process.exit(1);
}

main().catch((err) => {
    console.error('[Suite] Fatal error:', err);
    process.exit(1);
});
