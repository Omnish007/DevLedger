export interface SecretFinding {
    kind: string;
    label: string;
    matchPreview: string;
}

const SECRET_PATTERNS: ReadonlyArray<{ kind: string; label: string; regex: RegExp }> = [
    {
        kind: 'private_key',
        label: 'Private key block',
        regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
    },
    { kind: 'openai_key', label: 'OpenAI/API secret key', regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
    { kind: 'aws_access_key', label: 'AWS access key ID', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { kind: 'github_token', label: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
    { kind: 'google_api_key', label: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    { kind: 'slack_token', label: 'Slack token', regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g },
    { kind: 'stripe_key', label: 'Stripe live key', regex: /\b(?:sk|rk)_live_[0-9A-Za-z]{20,}\b/g },
    {
        kind: 'jwt',
        label: 'JWT token',
        regex: /\beyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{10,}\b/g,
    },
    {
        kind: 'db_connection_string',
        label: 'Database URI with credentials',
        regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss):\/\/[^:\s/]+:[^@\s]+@[^\s"'`]+/gi,
    },
];

function redactPreview(raw: string): string {
    if (raw.length <= 10) return '[redacted]';
    return `${raw.slice(0, 6)}…${raw.slice(-4)}`;
}

/** Fast deterministic scan detecting probable plaintext secrets before storage or export. */
export function scanForPlaintextSecrets(input: string): SecretFinding[] {
    if (!input || input.length < 16) return [];
    const findings: SecretFinding[] = [];
    const seen = new Set<string>();
    for (const pattern of SECRET_PATTERNS) {
        pattern.regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = pattern.regex.exec(input)) !== null) {
            const key = `${pattern.kind}:${match[0].slice(0, 12)}`;
            if (seen.has(key)) continue;
            seen.add(key);
            findings.push({
                kind: pattern.kind,
                label: pattern.label,
                matchPreview: redactPreview(match[0]),
            });
            if (findings.length >= 10) return findings;
        }
    }
    return findings;
}

/** Scrubs detected plaintext secrets into labeled placeholders (used for Context Packs & prompts). */
export function redactPlaintextSecrets(input: string): { text: string; redactedCount: number } {
    let text = input;
    let redactedCount = 0;
    for (const pattern of SECRET_PATTERNS) {
        pattern.regex.lastIndex = 0;
        text = text.replace(pattern.regex, () => {
            redactedCount += 1;
            return `[REDACTED:${pattern.kind}]`;
        });
    }
    return { text, redactedCount };
}

/** Generates a safe `.env.example` template preserving keys and comments while stripping all values. */
export function envToExample(envPlaintext: string): string {
    return envPlaintext
        .split(/\r?\n/)
        .map((line) => {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) return line;
            const eq = line.indexOf('=');
            if (eq <= 0) return line;
            const key = line.slice(0, eq).trim();
            return `${key}=`;
        })
        .join('\n');
}

const SECRET_ID_RE = /\bdata-secret-id=["']([a-zA-Z0-9-]+)["']/gi;

/** Ensures an MCP/programmatic note edit cannot silently drop embedded encrypted Secret Block references. */
export function findDroppedSecretBlockIds(
    existingHtml: string,
    nextContent: string,
    explicitlyRemovedIds: readonly string[] = [],
): string[] {
    const extractIds = (src: string): Set<string> => {
        const ids = new Set<string>();
        SECRET_ID_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = SECRET_ID_RE.exec(src)) !== null) {
            if (match[1]) ids.add(match[1]);
        }
        return ids;
    };
    const before = extractIds(existingHtml);
    if (!before.size) return [];
    const after = extractIds(nextContent);
    const allowed = new Set(explicitlyRemovedIds);
    const dropped: string[] = [];
    for (const id of before) {
        if (!after.has(id) && !allowed.has(id)) dropped.push(id);
    }
    return dropped;
}
