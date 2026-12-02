import type Database from 'better-sqlite3';
import { readAppSettingJson } from './app-settings-store.ts';

const EMBED_NAME_RE = /(embed|minilm|bge[-_:]|e5[-_:]|arctic-embed|snowflake-arctic)/i;
const DEFAULT_CHAT_CANDIDATES = [
    'llama3.2:3b',
    'qwen3:4b',
    'qwen2.5:3b',
    'qwen3.5:2b-q4_K_M',
    'qwen3.5:2b',
    'qwen3:1.7b',
    'llama3.2:1b',
];
const DEFAULT_EMBED_CANDIDATES = [
    'qwen3-embedding:0.6b',
    'qwen3-embedding',
    'nomic-embed-text:latest',
    'nomic-embed-text',
    'embeddinggemma',
    'embeddinggemma:latest',
    'bge-m3:latest',
    'bge-m3',
    'mxbai-embed-large:latest',
    'mxbai-embed-large',
    'all-minilm:latest',
    'all-minilm',
];

export function isEmbeddingModelName(name: string): boolean {
    return EMBED_NAME_RE.test(name);
}

export function matchInstalledModel(preferred: string, installed: readonly string[]): string | null {
    if (installed.includes(preferred)) return preferred;
    const withoutLatest = preferred.endsWith(':latest') ? preferred.slice(0, -7) : preferred;
    const withLatest = `${withoutLatest}:latest`;
    if (installed.includes(withLatest)) return withLatest;
    if (installed.includes(withoutLatest)) return withoutLatest;
    return null;
}

function readConfiguredModel(db: Database.Database, key: string): string | null {
    const value = readAppSettingJson<unknown>(db, key);
    if (typeof value !== 'string') return null;
    const parsed = value.trim();
    return parsed || null;
}

export function resolveChatModel(
    db: Database.Database,
    installed: readonly string[] = [],
): { model: string; explicit: boolean } {
    const configured = readConfiguredModel(db, 'ai.chatModel');
    if (configured) {
        if (!/^[A-Za-z0-9._:/-]{1,128}$/.test(configured)) {
            throw new Error('The configured local AI model name is invalid.');
        }
        return {
            model: matchInstalledModel(configured, installed) ?? configured,
            explicit: true,
        };
    }
    for (const candidate of DEFAULT_CHAT_CANDIDATES) {
        const hit = matchInstalledModel(candidate, installed);
        if (hit) return { model: hit, explicit: false };
    }
    const firstNonEmbed = installed.find((name) => !isEmbeddingModelName(name));
    return { model: firstNonEmbed ?? 'qwen3.5:2b-q4_K_M', explicit: false };
}

export function resolveEmbeddingModel(
    db: Database.Database,
    installed: readonly string[] = [],
): { model: string; explicit: boolean } {
    const configured = readConfiguredModel(db, 'ai.embeddingModel');
    if (configured) {
        if (!/^[A-Za-z0-9._:/-]{1,128}$/.test(configured)) {
            throw new Error('The configured embedding model name is invalid.');
        }
        return {
            model: matchInstalledModel(configured, installed) ?? configured,
            explicit: true,
        };
    }
    for (const candidate of DEFAULT_EMBED_CANDIDATES) {
        const hit = matchInstalledModel(candidate, installed);
        if (hit) return { model: hit, explicit: false };
    }
    const firstEmbed = installed.find((name) => isEmbeddingModelName(name));
    return { model: firstEmbed ?? 'nomic-embed-text:latest', explicit: false };
}

/** Guard against 512-token overflow on dense CSVs/logs when Ollama runs with truncate: false. */
export function getEmbeddingModelMaxChunkChars(model: string): number {
    if (
        /^(?:mxbai-embed|all-minilm|bge-(?:small|base|large)|snowflake-arctic-embed(?::|$)|e5-)/i.test(model)
    ) {
        return 1_500;
    }
    return 3_000;
}

export function formatTextForEmbeddingModel(
    text: string,
    model: string,
    role: 'document' | 'query',
    title?: string,
): string {
    const trimmed = text.trim();
    if (!trimmed) return '';
    if (/^nomic-embed/i.test(model)) {
        const prefix = role === 'document' ? 'search_document: ' : 'search_query: ';
        if (/^search_(?:document|query):\s/i.test(trimmed)) return trimmed;
        return `${prefix}${trimmed}`;
    }
    if (/^embeddinggemma/i.test(model)) {
        if (role === 'query') {
            if (/^task:\s*search result\s*\|\s*query:/i.test(trimmed)) return trimmed;
            return `task: search result | query: ${trimmed}`;
        }
        if (/^title:\s/i.test(trimmed) && /\s*\|\s*text:/i.test(trimmed)) return trimmed;
        const cleanTitle = title?.replace(/\s+/g, ' ').trim();
        return `title: ${cleanTitle || 'none'} | text: ${trimmed}`;
    }
    if (/^qwen3-embedding/i.test(model)) {
        if (role === 'query') {
            if (/^Instruct:/i.test(trimmed)) return trimmed;
            return `Instruct: Given a developer workspace query, retrieve relevant notes, tasks, contacts, or documents.\nQuery: ${trimmed}`;
        }
        return trimmed;
    }
    return trimmed;
}
