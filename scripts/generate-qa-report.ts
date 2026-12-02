import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDatabase } from '../src/main/database/connection.ts';
import { OllamaService } from '../src/main/services/ollama.ts';
import { resolveWorkspaceDatabasePath } from '../src/main/workspace-database-startup-core.ts';

interface QuestionSpec {
    id: string;
    category: string;
    question: string;
    projectScope?: string;
}

const QUESTIONS: QuestionSpec[] = [
    {
        id: 'Q1',
        category: 'Incident & Postmortem (AetherPay)',
        question: 'What caused the Nov 2025 webhook retry storm and what was fixed?',
    },
    {
        id: 'Q2',
        category: 'Blockers & Ownership (AetherPay)',
        question: 'What is blocking HMAC secret rotation in AetherPay?',
    },
    {
        id: 'Q3',
        category: 'Architecture Decision (AetherPay)',
        question: 'Why did AetherPay choose PostgreSQL over Redis alone for idempotency keys?',
    },
    {
        id: 'Q4',
        category: 'Cost Optimization (Nimbus)',
        question: 'How much money did migrating from Redshift to Nimbus Lakehouse save?',
    },
    {
        id: 'Q5',
        category: 'Performance & Kernel Bug (Kestrel)',
        question: 'What caused the eBPF kernel slab memory leak in Kestrel and how was it fixed?',
    },
    {
        id: 'Q6',
        category: 'Security & Compliance (Vanguard)',
        question: 'Summarize the SAML XML wrapping audit and WebAuthn passkeys in Vanguard',
    },
    {
        id: 'Q7',
        category: 'Hardware & Field Pilot (Helios POS)',
        question:
            'Why did the Star Bluetooth printer disconnect in the Austin pilot and why is Helios on hold?',
    },
    {
        id: 'Q8',
        category: 'CI/CD & Supply Chain (Sentinel)',
        question: 'How fast do Firecracker microVMs boot in Sentinel and how are artifacts signed?',
    },
    {
        id: 'Q9',
        category: 'Legacy Migration (Pulse)',
        question: 'How was Pulse Customer Portal sunset and where were legacy billing routes redirected?',
    },
    {
        id: 'Q10',
        category: 'Load Testing & Latency (AetherPay)',
        question: 'What were the Q3 2026 AetherPay load test TPS and P99 latency results?',
    },
    {
        id: 'Q11',
        category: 'Time Tracking & Work Logs (AetherPay)',
        question:
            'How many hours were logged on the Postgres and Redis idempotency middleware task in AetherPay?',
    },
    {
        id: 'Q12',
        category: 'Team & Contacts (Kestrel)',
        question: 'Who is on the team for Kestrel Observability and what are their roles?',
    },
];

async function main(): Promise<void> {
    const dataDir = join(homedir(), '.config', 'devledger-desktop');
    const dbPath = resolveWorkspaceDatabasePath(dataDir);
    const outIdx = process.argv.indexOf('--out');
    const outPath = outIdx !== -1 && process.argv[outIdx + 1] ? resolve(process.argv[outIdx + 1]!) : null;

    const db = openDatabase(dbPath);
    const ollama = new OllamaService(db);

    const lines: string[] = [
        '# DevLedger AI Q&A Report (2-Year Seeded Workspace)',
        '',
        `- **Database**: \`${dbPath}\``,
        `- **Embedding Model**: \`embeddinggemma-2:270m\` (1,578 indexed chunks)`,
        `- **Chat / Summary Model**: \`gemma3:1b\``,
        `- **Generated At**: ${new Date().toISOString()}`,
        '',
        '---',
        '',
    ];

    for (const q of QUESTIONS) {
        const t0 = Date.now();
        try {
            const res = await ollama.summarize(q.question);
            const ms = Date.now() - t0;
            lines.push(`## ${q.id}. ${q.category}`);
            lines.push(`**Question Asked:** \`${q.question}\``);
            lines.push('');
            lines.push(`**Real Answer Returned (\`${res.model}\`, ${ms}ms, cached=${res.cached}):**`);
            lines.push(`> ${res.summary}`);
            lines.push('');
            lines.push(`**Cited Sources (${res.citations.length}):**`);
            for (const [idx, c] of res.citations.entries()) {
                lines.push(`${idx + 1}. **[${c.type}]** ${c.title}`);
            }
            lines.push('');
            lines.push('---');
            lines.push('');
            console.log(`[QA] ${q.id} done (${ms}ms, citations=${res.citations.length})`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            lines.push(`## ${q.id}. ${q.category}`);
            lines.push(`**Question Asked:** \`${q.question}\``);
            lines.push(`**Error Returned:** \`${msg}\``);
            lines.push('');
            lines.push('---');
            lines.push('');
            console.error(`[QA] ${q.id} failed: ${msg}`);
        }
    }

    db.close();
    const report = lines.join('\n');
    if (outPath) {
        writeFileSync(outPath, report, 'utf8');
        console.log(`[QA] Report written to ${outPath}`);
    } else {
        console.log(report);
    }
}

main().catch((err) => {
    console.error('[QA] Fatal:', err);
    process.exit(1);
});
