import { createHash } from 'node:crypto';
import { stripHtmlToPlainText } from './html-text.ts';

const IDENTIFIER_RE =
    /\b[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+|-[A-Za-z0-9]+|\.[A-Za-z0-9]+|[A-Z][a-z0-9]+)+\b/g;

/** Splits camelCase, PascalCase, snake_case, kebab-case, and dotted identifiers while preserving originals. */
export function extractSearchIdentifiers(plainText: string): string {
    if (!plainText) return '';
    const tokens = new Set<string>();
    const matches = plainText.match(IDENTIFIER_RE) ?? [];
    for (const raw of matches.slice(0, 400)) {
        const lower = raw.toLowerCase();
        tokens.add(lower);
        const split = raw
            .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
            .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
            .replace(/[._-]+/g, ' ')
            .toLowerCase()
            .split(/\s+/)
            .filter((part) => part.length >= 2);
        for (const part of split) tokens.add(part);
    }
    return [...tokens].join(' ').slice(0, 40_000);
}

/** SHA-256 content hash used to detect stale Note Memory Cards. */
export function computeContentHash(content: string): string {
    return createHash('sha256').update(content, 'utf8').digest('hex');
}

/** Computes clean FTS-ready fields from raw TipTap HTML or Markdown (never indexes secret-block markup). */
export function buildNoteSearchFields(content: string): {
    searchBody: string;
    searchIdentifiers: string;
    contentHash: string;
} {
    const searchBody = stripHtmlToPlainText(content);
    return {
        searchBody,
        searchIdentifiers: extractSearchIdentifiers(searchBody),
        contentHash: computeContentHash(content),
    };
}

export interface RankedIdItem<T> {
    item: T;
    key: string;
}

/** Scale-invariant Reciprocal Rank Fusion (RRF) across multiple ranked candidate lists. */
export function fuseByRrf<T>(
    lists: ReadonlyArray<ReadonlyArray<RankedIdItem<T>>>,
    options: { k?: number; weights?: readonly number[]; bonus?: (item: T) => number } = {},
): Array<{ item: T; score: number }> {
    const k = options.k ?? 60;
    const totals = new Map<string, { item: T; score: number }>();
    lists.forEach((list, listIndex) => {
        const weight = options.weights?.[listIndex] ?? 1;
        const seenInList = new Set<string>();
        for (let rank = 0; rank < list.length; rank += 1) {
            const entry = list[rank]!;
            if (seenInList.has(entry.key)) continue;
            seenInList.add(entry.key);
            const delta = weight / (k + rank + 1);
            const existing = totals.get(entry.key);
            if (existing) existing.score += delta;
            else totals.set(entry.key, { item: entry.item, score: delta });
        }
    });
    const bonus = options.bonus;
    return [...totals.values()]
        .map((entry) => ({ item: entry.item, score: entry.score + (bonus ? bonus(entry.item) : 0) }))
        .sort((a, b) => b.score - a.score);
}

export interface NoteOutlineHeading {
    level: number;
    text: string;
    startOffset: number;
    charLength: number;
    approxTokens: number;
}

function normalizeNoteLines(content: string): string {
    if (!/<\/?(?:h[1-6]|p|div|li|br|pre|blockquote)\b/i.test(content)) return content;
    return content
        .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
            const text = stripHtmlToPlainText(inner);
            return `\n${'#'.repeat(Number(level))} ${text}\n`;
        })
        .replace(/<\/(?:p|div|li|tr|blockquote|pre)>|<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '');
}

/** Extracts a lightweight heading outline (H1–H3) with section sizes for bounded MCP reads. */
export function extractNoteOutline(content: string): NoteOutlineHeading[] {
    const normalized = normalizeNoteLines(content);
    const lines = normalized.split('\n');
    const headings: Array<{ level: number; text: string; offset: number }> = [];
    let offset = 0;
    for (const line of lines) {
        const match = /^(#{1,3})\s+(.+?)\s*$/.exec(line.trim());
        if (match) {
            headings.push({ level: match[1]!.length, text: match[2]!, offset });
        }
        offset += line.length + 1;
    }
    return headings.map((h, idx) => {
        const next = headings.slice(idx + 1).find((cand) => cand.level <= h.level);
        const end = next ? next.offset : normalized.length;
        const charLength = Math.max(0, end - h.offset);
        return {
            level: h.level,
            text: h.text,
            startOffset: h.offset,
            charLength,
            approxTokens: Math.ceil(charLength / 4),
        };
    });
}

/** Returns only the section matching a heading query (keeps context windows lean on large notes). */
export function extractNoteSection(
    content: string,
    headingQuery: string,
    maxChars = 12_000,
): { heading: string; text: string; truncated: boolean } | null {
    const normalized = normalizeNoteLines(content);
    const outline = extractNoteOutline(normalized);
    const needle = headingQuery.trim().toLowerCase();
    const match =
        outline.find((h) => h.text.toLowerCase() === needle) ??
        outline.find((h) => h.text.toLowerCase().includes(needle));
    if (!match) return null;
    const raw = normalized.slice(match.startOffset, match.startOffset + match.charLength).trim();
    const truncated = raw.length > maxChars;
    return {
        heading: match.text,
        text: truncated ? `${raw.slice(0, maxChars)}\n… [truncated]` : raw,
        truncated,
    };
}

const tzOffsetFormatters = new Map<string, Intl.DateTimeFormat>();
const tzDateFormatters = new Map<string, Intl.DateTimeFormat>();

function getOrCreateFormatter(
    cache: Map<string, Intl.DateTimeFormat>,
    key: string,
    factory: () => Intl.DateTimeFormat,
): Intl.DateTimeFormat {
    const cached = cache.get(key);
    if (cached) return cached;
    const created = factory();
    if (cache.size < 64) cache.set(key, created);
    return created;
}

function getTimeZoneOffsetMs(utcMs: number, timeZone: string): number {
    const formatter = getOrCreateFormatter(
        tzOffsetFormatters,
        timeZone,
        () =>
            new Intl.DateTimeFormat('en-US', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
            }),
    );
    const parts = Object.fromEntries(formatter.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(
        Number(parts['year']),
        Number(parts['month']) - 1,
        Number(parts['day']),
        Number(parts['hour']) % 24,
        Number(parts['minute']),
        Number(parts['second']),
    );
    return asUtc - utcMs;
}

/** Converts a local calendar date (YYYY-MM-DD) in an IANA timezone into exact UTC ISO start/end bounds. */
export function localDayBoundsUtc(dateStr: string, timeZone?: string): { startIso: string; endIso: string } {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new Error('Expected date in YYYY-MM-DD format.');
    const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const [year, month, day] = dateStr.split('-').map(Number);
    const approxStartUtc = Date.UTC(year!, month! - 1, day!, 0, 0, 0, 0);
    const startOffset = getTimeZoneOffsetMs(approxStartUtc, tz);
    const startMs = approxStartUtc - startOffset;
    const approxEndUtc = Date.UTC(year!, month! - 1, day! + 1, 0, 0, 0, 0);
    const endOffset = getTimeZoneOffsetMs(approxEndUtc, tz);
    const endMs = approxEndUtc - endOffset;
    return { startIso: new Date(startMs).toISOString(), endIso: new Date(endMs).toISOString() };
}

function formatDateInTimeZone(date: Date, timeZone: string): string {
    const formatter = getOrCreateFormatter(
        tzDateFormatters,
        timeZone,
        () =>
            new Intl.DateTimeFormat('en-CA', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
            }),
    );
    const parts = Object.fromEntries(formatter.formatToParts(date).map((p) => [p.type, p.value]));
    return `${parts['year']}-${parts['month']}-${parts['day']}`;
}

export type TimeWindowPreset = 'today' | 'yesterday' | 'last_7_days' | 'this_week' | 'last_48_hours';

/** Resolves a named or explicit time window into exact UTC bounds in the user's timezone. */
export function resolveTimeWindow(
    window: TimeWindowPreset | { from: string; to?: string | undefined },
    timeZone?: string | undefined,
    now = new Date(),
): { startIso: string; endIso: string; label: string; timeZone: string } {
    const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const todayStr = formatDateInTimeZone(now, tz);
    if (typeof window === 'object') {
        const start = localDayBoundsUtc(window.from, tz).startIso;
        const end = localDayBoundsUtc(window.to ?? window.from, tz).endIso;
        return {
            startIso: start,
            endIso: end,
            label: `${window.from} to ${window.to ?? window.from}`,
            timeZone: tz,
        };
    }
    if (window === 'today') {
        return { ...localDayBoundsUtc(todayStr, tz), label: `today (${todayStr})`, timeZone: tz };
    }
    if (window === 'yesterday') {
        const yDate = new Date(Date.parse(`${todayStr}T12:00:00Z`) - 24 * 60 * 60 * 1000)
            .toISOString()
            .slice(0, 10);
        return { ...localDayBoundsUtc(yDate, tz), label: `yesterday (${yDate})`, timeZone: tz };
    }
    if (window === 'last_48_hours') {
        return {
            startIso: new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString(),
            endIso: now.toISOString(),
            label: 'last 48 hours',
            timeZone: tz,
        };
    }
    const daysBack = window === 'this_week' ? (new Date(`${todayStr}T12:00:00Z`).getUTCDay() + 6) % 7 : 6;
    const startStr = new Date(Date.parse(`${todayStr}T12:00:00Z`) - daysBack * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
    return {
        startIso: localDayBoundsUtc(startStr, tz).startIso,
        endIso: localDayBoundsUtc(todayStr, tz).endIso,
        label:
            window === 'this_week'
                ? `this week (from ${startStr})`
                : `last 7 days (${startStr} to ${todayStr})`,
        timeZone: tz,
    };
}
