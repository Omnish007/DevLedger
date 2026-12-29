export function stripControlCharacters(value: string, replaceWith = '', includeDelete = false): string {
    let result = '';
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        const isAsciiControl = code <= 0x1f || (includeDelete && code === 0x7f);
        result += isAsciiControl ? replaceWith : value[index]!;
    }
    return result;
}

export function hasControlCharacters(value: string): boolean {
    for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code <= 0x1f || code === 0x7f) return true;
    }
    return false;
}

const OUTER_PUNCTUATION_RE = /^[.,!?;:'"()[\]{}]+|[.,!?;:'"()[\]{}]+$/g;
const SEARCH_STOPWORDS = new Set(
    (
        'a about after all also an and are as at be because been before between both by can could did do does ' +
        'each find for from get had has have how in into is it its just like make more must need not of on only ' +
        'or other our out over should some still such tell than that the their them then there these they thing ' +
        'this to using want was we were what when where which who why will with would your'
    ).split(' '),
);

/** Known structured search operators handled by `parseSearchQuery`; developer colons (error:502, port:5432) stay literal text. */
const KNOWN_FILTER_PREFIX_RE = /^(?:p|type|is|after|before|folder|archived):/i;

export function normalizeSearchTerms(query: string): string[] {
    return query
        .trim()
        .split(/\s+/)
        .map((part) => stripControlCharacters(part).trim().replace(OUTER_PUNCTUATION_RE, ''))
        .filter(Boolean)
        .slice(0, 12);
}

function extractExactPhrases(query: string): string[] {
    const phrases: string[] = [];
    const re = /"([^"]{2,120})"/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(query)) !== null) {
        const clean = stripControlCharacters(match[1]!).replace(/\s+/g, ' ').trim();
        if (clean.length >= 2) phrases.push(clean);
        if (phrases.length >= 4) break;
    }
    return phrases;
}

function quoteFtsPrefix(term: string): string {
    const escaped = term.replaceAll('"', '""');
    return term.length <= 2 ? `"${escaped}"` : `"${escaped}"*`;
}

export function safeFtsQuery(query: string): string {
    return normalizeSearchTerms(query).map(quoteFtsPrefix).join(' AND ');
}

export interface LexicalQueryPlan {
    strictFts: string;
    contentFts: string;
    relaxedFts: string;
    phraseFts: string;
    contentTokens: string[];
    phrases: string[];
    hasUnknownOperator: boolean;
}

export function buildLexicalQueryPlan(query: string): LexicalQueryPlan {
    const phrases = extractExactPhrases(query);
    const rawTerms = normalizeSearchTerms(query);
    // Only flag malformed known filter operators so developer literals (error:502, port:5432, node:crypto) keep recall.
    const hasUnknownOperator = rawTerms.some((term) => KNOWN_FILTER_PREFIX_RE.test(term));
    const strictFts = rawTerms.map(quoteFtsPrefix).join(' AND ');
    const phraseFts = phrases.map((p) => `"${p.replaceAll('"', '""')}"`).join(' AND ');
    if (!rawTerms.length || hasUnknownOperator) {
        return {
            strictFts,
            contentFts: strictFts,
            relaxedFts: '',
            phraseFts,
            contentTokens: rawTerms,
            phrases,
            hasUnknownOperator,
        };
    }
    const subTokens =
        rawTerms
            .join(' ')
            .normalize('NFKC')
            .match(/[\p{L}\p{N}_]{2,}/gu)
            ?.slice(0, 16) ?? rawTerms;
    const filtered = subTokens.filter((token) => !SEARCH_STOPWORDS.has(token.toLowerCase()));
    const contentTokens = [
        ...new Set((filtered.length ? filtered : subTokens).map((t) => t.toLowerCase())),
    ].slice(0, 12);
    return {
        strictFts,
        contentFts: contentTokens.map(quoteFtsPrefix).join(' AND '),
        relaxedFts: contentTokens.map(quoteFtsPrefix).join(' OR '),
        phraseFts,
        contentTokens,
        phrases,
        hasUnknownOperator: false,
    };
}

export function safeDisplayName(value: string, maxLength = 180): string {
    const name = stripControlCharacters(value, '', true).trim();
    return name.slice(0, maxLength);
}
