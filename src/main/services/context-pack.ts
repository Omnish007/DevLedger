import type Database from 'better-sqlite3';
import { envToExample, redactPlaintextSecrets } from '../../domain/secret-scanner.ts';
import { stripHtmlToPlainText } from '../../domain/html-text.ts';

export const AUTO_LEDGER_MCP_INSTRUCTIONS = [
    'You are connected to DevLedger — the user’s local-first engineering flight recorder, vault, and project memory.',
    'ZERO-MEMORY AUTO-LEDGER RULES:',
    '1. For broad/vague prompts ("check StayLuxe", "what is going on?"), call workspace_pulse or work_digest (default last_7_days) — never request all notes.',
    '2. For specific questions ("why is register customer status pending?"), call search with scope="all_time" and 2–4 synonym query variants (queries: [...]). Trust raw snippet()/get_section for exact facts.',
    '3. Automatically log meaningful engineering events via auto_capture WITHOUT waiting to be asked: technical decisions -> eventType="adr", proposals -> "rfc", action items -> "task", waits -> "blocker", outage RCAs -> "postmortem". Always provide summary, keyFacts[], and searchTerms[] so future recall is instant.',
    '4. NEVER write plaintext API keys, passwords, tokens, PEM private keys, or DB connection URIs into ordinary notes or memory cards.',
    '5. Echo the compact 1-line receipt returned by auto_capture back to the user.',
].join('\n');

export function buildProjectContextPack(
    db: Database.Database,
    projectId: string,
    format: 'markdown' | 'agents_md' | 'chatgpt_prompt' = 'markdown',
): { content: string; redactedCount: number } {
    const project = db
        .prepare('SELECT id, name, description, status FROM projects WHERE id = ? AND deleted_at IS NULL')
        .get(projectId) as { id: string; name: string; description: string; status: string } | undefined;
    if (!project) throw new Error('Project not found.');

    const adrs = db
        .prepare(
            `SELECT title, ai_summary, lifecycle_status, search_body FROM notes
             WHERE project_id = ? AND deleted_at IS NULL AND locked = 0 AND archived_at IS NULL
               AND (title LIKE 'ADR-%' OR lifecycle_status IN ('accepted','proposed'))
             ORDER BY updated_at DESC LIMIT 12`,
        )
        .all(projectId) as Array<{
        title: string;
        ai_summary: string;
        lifecycle_status: string;
        search_body: string;
    }>;

    const tasks = db
        .prepare(
            `SELECT t.title, t.status, t.priority, tb.reason AS blocker
             FROM tasks t LEFT JOIN task_blockers tb ON tb.task_id = t.id AND tb.resolved_at IS NULL
             WHERE t.project_id = ? AND t.deleted_at IS NULL AND t.status NOT IN ('completed','cancelled')
             ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END, t.updated_at DESC
             LIMIT 20`,
        )
        .all(projectId) as Array<{ title: string; status: string; priority: string; blocker: string | null }>;

    const secretMeta = db
        .prepare(
            `SELECT s.label, s.kind FROM note_secret_blocks s
             JOIN notes n ON n.id = s.note_id
             WHERE n.project_id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL
             ORDER BY s.kind, s.label`,
        )
        .all(projectId) as Array<{ label: string; kind: string }>;

    const sections: string[] = [
        `# ${project.name} — DevLedger Context Pack`,
        project.description ? project.description : '',
        `Status: ${project.status}`,
        '',
        '## Key Decisions (ADRs)',
        adrs.length
            ? adrs
                  .map(
                      (a) =>
                          `- **[${a.lifecycle_status}] ${a.title}**: ${a.ai_summary || stripHtmlToPlainText(a.search_body).slice(0, 180)}`,
                  )
                  .join('\n')
            : '- No ADRs logged yet.',
        '',
        '## Open Tasks & Blockers',
        tasks.length
            ? tasks
                  .map(
                      (t) =>
                          `- [${t.status} · ${t.priority}] ${t.title}${t.blocker ? ` *(Blocked: ${t.blocker})*` : ''}`,
                  )
                  .join('\n')
            : '- No open tasks.',
    ];

    if (secretMeta.length) {
        sections.push(
            '',
            '## Configured Vault Secrets (Metadata Only — No Values)',
            ...secretMeta.map((s) => `- \`${s.label}\` (${s.kind})`),
        );
    }

    if (format === 'agents_md' || format === 'chatgpt_prompt') {
        sections.push('', '## DevLedger Auto-Ledger Protocol', AUTO_LEDGER_MCP_INSTRUCTIONS);
    }

    const raw = sections.filter((line) => line !== undefined).join('\n');
    const scrubbed = redactPlaintextSecrets(raw);
    return { content: scrubbed.text, redactedCount: scrubbed.redactedCount };
}

/** Builds a safe `.env.example` from a decrypted `.env` secret block without leaking values. */
export function buildRedactedEnvExample(envPlaintext: string): string {
    return envToExample(envPlaintext);
}
