export interface RankedEntity {
    id: string;
    type: string;
}

export interface RankedResult<T extends RankedEntity> {
    result: T;
    score: number;
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
    if (delimiter === '\t') return line.split('\t').map((cell) => cell.trim());
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i]!;
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i += 1;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === delimiter && !inQuotes) {
            cells.push(current.trim());
            current = '';
        } else {
            current += ch;
        }
    }
    cells.push(current.trim());
    return cells;
}

/**
 * Preserves schema context when chunking CSV/TSV tables by binding each cell to its column header.
 */
function serializeTabularBlock(paragraph: string): string[] | null {
    const lines = paragraph
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
    if (lines.length < 3) return null;
    for (const delimiter of ['\t', ','] as const) {
        const header = splitDelimitedLine(lines[0]!, delimiter);
        if (header.length < 2 || header.length > 24) continue;
        if (header.some((col) => !col || col.length > 48)) continue;
        const rows = lines.slice(1).map((line) => splitDelimitedLine(line, delimiter));
        if (!rows.every((row) => row.length === header.length)) continue;
        const formattedRows = rows.map((row) => row.map((val, idx) => `${header[idx]!}: ${val}`).join(' | '));
        const groups: string[] = [];
        for (let i = 0; i < formattedRows.length; i += 4) {
            groups.push(formattedRows.slice(i, i + 4).join('; '));
        }
        return groups;
    }
    return null;
}

function expandStructuredParagraphs(normalized: string): string[] {
    const rawBlocks = normalized
        .split(/\n{2,}/)
        .map((part) => part.trim())
        .filter(Boolean);
    const expanded: string[] = [];
    for (const block of rawBlocks) {
        const tableGroups = serializeTabularBlock(block);
        if (tableGroups) {
            expanded.push(...tableGroups);
            continue;
        }
        // Split Markdown headings into distinct sections so unrelated headings do not merge across chunk boundaries.
        const headingSections = block
            .split(/\n(?=#{1,3}\s+)/)
            .map((part) => part.trim())
            .filter(Boolean);
        expanded.push(...headingSections);
    }
    return expanded;
}

/** Approximate 400-token chunks with 15% word overlap and character-length guard; paragraph and table boundaries are preferred. */
export function splitIntoChunks(
    value: string,
    targetWords = 400,
    overlapWords = 60,
    maxChars = 3_200,
): string[] {
    if (!Number.isInteger(targetWords) || targetWords < 40 || targetWords > 2_000)
        throw new Error('Chunk size must be between 40 and 2,000 words.');
    if (!Number.isInteger(overlapWords) || overlapWords < 0 || overlapWords >= targetWords)
        throw new Error('Chunk overlap must be smaller than the chunk size.');
    if (!Number.isInteger(maxChars) || maxChars < 400 || maxChars > 24_000)
        throw new Error('Chunk character limit must be between 400 and 24,000 characters.');
    const lineNormalized = value.replace(/\r\n?/g, '\n');
    let hasControl = false;
    for (let i = 0; i < lineNormalized.length; i += 1) {
        const code = lineNormalized.charCodeAt(i);
        if (code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)) {
            hasControl = true;
            break;
        }
    }
    let cleaned = lineNormalized;
    if (hasControl) {
        const chars = new Array<string>(lineNormalized.length);
        for (let i = 0; i < lineNormalized.length; i += 1) {
            const code = lineNormalized.charCodeAt(i);
            chars[i] =
                code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f)
                    ? ' '
                    : lineNormalized[i]!;
        }
        cleaned = chars.join('');
    }
    const normalized = cleaned.trim();
    if (!normalized) return [];
    const paragraphs = expandStructuredParagraphs(normalized);
    const chunks: string[] = [];
    let current: string[] = [];
    let wordCount = 0;
    let charCount = 0;
    const emit = () => {
        if (current.length) chunks.push(current.join(' ').trim());
    };
    const pushSegment = (segment: string, count: number) => {
        current.push(segment);
        wordCount += count;
        charCount += (charCount > 0 ? 1 : 0) + segment.length;
    };
    const rotateOverlap = () => {
        const previousWords = current.join(' ').split(/\s+/).slice(-overlapWords);
        const kept: string[] = [];
        let keptChars = 0;
        for (let i = previousWords.length - 1; i >= 0; i -= 1) {
            const w = previousWords[i]!;
            const nextChars = keptChars + (kept.length > 0 ? 1 : 0) + w.length;
            if (nextChars > Math.floor(maxChars * 0.35)) break;
            kept.unshift(w);
            keptChars = nextChars;
        }
        current = kept.length ? [kept.join(' ')] : [];
        wordCount = kept.length;
        charCount = keptChars;
    };
    for (const paragraph of paragraphs) {
        const words = paragraph.split(/\s+/).filter(Boolean);
        let offset = 0;
        while (offset < words.length) {
            const wordCapacity = Math.max(1, targetWords - wordCount);
            let take = 0;
            let addedChars = 0;
            while (take < wordCapacity && offset + take < words.length) {
                const nextWord = words[offset + take]!;
                const nextLen = addedChars + (charCount + addedChars > 0 ? 1 : 0) + nextWord.length;
                if (take > 0 && charCount + nextLen > maxChars) break;
                if (take === 0 && charCount > 0 && charCount + 1 + nextWord.length > maxChars) break;
                addedChars = nextLen;
                take += 1;
            }
            if (take === 0) {
                emit();
                current = [];
                wordCount = 0;
                charCount = 0;
                continue;
            }
            const slice = words.slice(offset, offset + take);
            const joined = slice.join(' ');
            pushSegment(joined.length > maxChars ? joined.slice(0, maxChars) : joined, take);
            offset += take;
            if (wordCount >= targetWords || charCount >= maxChars) {
                emit();
                rotateOverlap();
            }
        }
    }
    emit();
    return chunks.filter((chunk, index) => chunk && (index === 0 || chunk !== chunks[index - 1]));
}

export function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
    if (!left.length || left.length !== right.length) return Number.NEGATIVE_INFINITY;
    let dot = 0;
    let leftNorm = 0;
    let rightNorm = 0;
    for (let index = 0; index < left.length; index += 1) {
        const a = left[index]!;
        const b = right[index]!;
        if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.NEGATIVE_INFINITY;
        dot += a * b;
        leftNorm += a * a;
        rightNorm += b * b;
    }
    if (leftNorm === 0 || rightNorm === 0) return Number.NEGATIVE_INFINITY;
    return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/** Int8 scalar quantization (SQ8) preserves ~99% cosine recall while shrinking SQLite vector storage 4x+. */
export function quantizeInt8Vector(vector: readonly number[]): { bytes: Uint8Array; norm: number } {
    if (!vector.length || vector.some((value) => !Number.isFinite(value))) {
        throw new Error('Cannot quantize an empty or non-finite vector.');
    }
    let maxAbs = 0;
    for (let i = 0; i < vector.length; i += 1) {
        const abs = Math.abs(vector[i]!);
        if (abs > maxAbs) maxAbs = abs;
    }
    const int8 = new Int8Array(vector.length);
    if (maxAbs === 0) return { bytes: new Uint8Array(int8.buffer), norm: 0 };
    const scale = 127 / maxAbs;
    let normSq = 0;
    for (let i = 0; i < vector.length; i += 1) {
        const q = Math.max(-127, Math.min(127, Math.round(vector[i]! * scale)));
        int8[i] = q;
        normSq += q * q;
    }
    return {
        bytes: new Uint8Array(int8.buffer, int8.byteOffset, int8.byteLength),
        norm: Math.sqrt(normSq),
    };
}

export function cosineSimilarityInt8(
    queryVector: readonly number[],
    queryNorm: number,
    quantizedBytes: Uint8Array,
    quantizedNorm: number,
): number {
    if (
        !queryVector.length ||
        queryVector.length !== quantizedBytes.byteLength ||
        queryNorm <= 0 ||
        quantizedNorm <= 0
    ) {
        return Number.NEGATIVE_INFINITY;
    }
    const int8 = new Int8Array(quantizedBytes.buffer, quantizedBytes.byteOffset, quantizedBytes.byteLength);
    let dot = 0;
    for (let i = 0; i < queryVector.length; i += 1) {
        dot += queryVector[i]! * int8[i]!;
    }
    return dot / (queryNorm * quantizedNorm);
}

/**
 * Normalized Convex Combination fusion (Bruch et al., 2023): preserves relevance score magnitudes
 * across lexical BM25 and dense cosine retrievers, with optional soft project-mention boost.
 */
export function convexCombinationFusion<T extends RankedEntity & { projectId?: string | null }>(
    lexicalScored: ReadonlyArray<RankedResult<T>>,
    semanticScored: ReadonlyArray<RankedResult<T>>,
    options: {
        alpha?: number;
        boostedProjectIds?: ReadonlySet<string>;
        projectBoost?: number;
    } = {},
): RankedResult<T>[] {
    const alpha = options.alpha ?? 0.65;
    const projectBoost = options.projectBoost ?? 0.16;
    const boostedProjectIds = options.boostedProjectIds;

    const topLex = lexicalScored[0]?.score ?? 0;
    const topSem = semanticScored[0]?.score ?? 0;
    const minSem = semanticScored.length
        ? Math.min(semanticScored[semanticScored.length - 1]!.score, topSem * 0.85)
        : 0;
    const semSpan = Math.max(topSem - minSem, 0.04);

    const fused = new Map<string, { result: T; lex: number; sem: number }>();

    lexicalScored.forEach((entry, rank) => {
        const key = `${entry.result.type}:${entry.result.id}`;
        const rawNorm = topLex > 0 ? Math.max(0, Math.min(1, entry.score / topLex)) : 0;
        const rankTerm = 1 / (1 + rank * 0.25);
        const lexScore = rawNorm * 0.8 + rankTerm * 0.2;
        const current = fused.get(key);
        if (!current) {
            fused.set(key, { result: entry.result, lex: lexScore, sem: 0 });
        } else if (lexScore > current.lex) {
            current.lex = lexScore;
        }
    });

    semanticScored.forEach((entry, rank) => {
        const key = `${entry.result.type}:${entry.result.id}`;
        const rawNorm = Math.max(0, Math.min(1, (entry.score - minSem) / semSpan));
        const rankTerm = 1 / (1 + rank * 0.15);
        const semScore = rawNorm * 0.85 + rankTerm * 0.15;
        const current = fused.get(key);
        if (!current) {
            fused.set(key, { result: entry.result, lex: 0, sem: semScore });
        } else if (semScore > current.sem) {
            current.sem = semScore;
        }
    });

    const output: RankedResult<T>[] = [];
    for (const entry of fused.values()) {
        const boost =
            boostedProjectIds && entry.result.projectId && boostedProjectIds.has(entry.result.projectId)
                ? projectBoost
                : 0;
        output.push({
            result: entry.result,
            score: alpha * entry.sem + (1 - alpha) * entry.lex + boost,
        });
    }
    return output.sort((a, b) => b.score - a.score);
}

/**
 * Drops weak tail distractors whose fused relevance drops sharply below rank #1,
 * preventing 1B-3B models from weaving unrelated records into summaries.
 */
export function pruneByScoreGap<T extends RankedEntity>(
    scoredItems: ReadonlyArray<RankedResult<T>>,
    maxItems = 8,
    minRatio = 0.52,
): T[] {
    if (!scoredItems.length) return [];
    const topScore = scoredItems[0]!.score;
    const kept: T[] = [scoredItems[0]!.result];
    for (let i = 1; i < scoredItems.length && kept.length < maxItems; i += 1) {
        const item = scoredItems[i]!;
        if (item.score >= topScore * minRatio || (i === 1 && item.score >= topScore * 0.36)) {
            kept.push(item.result);
        }
    }
    return kept;
}

/** Reciprocal Rank Fusion keeps lexical and semantic ranks comparable without mixing raw score scales. */
export function reciprocalRankFusion<T extends RankedEntity>(
    rankedLists: ReadonlyArray<readonly T[]>,
    rankConstant = 60,
    weights?: readonly number[],
): RankedResult<T>[] {
    if (!Number.isInteger(rankConstant) || rankConstant < 1 || rankConstant > 1_000)
        throw new Error('Invalid reciprocal-rank constant.');
    const scores = new Map<string, { result: T; score: number }>();
    rankedLists.forEach((list, listIndex) => {
        const weight = weights?.[listIndex] ?? 1;
        if (weight <= 0) return;
        list.forEach((result, index) => {
            const key = `${result.type}:${result.id}`;
            const existing = scores.get(key);
            scores.set(key, {
                result: existing?.result ?? result,
                score: (existing?.score ?? 0) + weight / (rankConstant + index + 1),
            });
        });
    });
    return [...scores.values()].sort((a, b) => b.score - a.score);
}

/**
 * Reorders top-k sources to mitigate the "Lost in the Middle" primacy/recency effect (Liu et al., 2023):
 * highest-ranked items occupy the beginning and end of the prompt window.
 */
export function orderForLostInMiddle<T>(items: readonly T[]): T[] {
    if (items.length <= 2) return [...items];
    const head: T[] = [];
    const tail: T[] = [];
    items.forEach((item, index) => {
        if (index % 2 === 0) head.push(item);
        else tail.unshift(item);
    });
    return [...head, ...tail];
}

/**
 * Caps repeated near-identical recurring notes/tasks (e.g. weekly sprint templates)
 * so one repetitive template cannot crowd out distinct architectural notes or documents in top-k AI context.
 */
export function diversifyByTitleStem<T>(
    items: readonly T[],
    limit: number,
    maxPerStem = 2,
    getTitle: (item: T) => string = (item) => (item as { title: string }).title,
): T[] {
    const selected: T[] = [];
    const overflow: T[] = [];
    const stemCounts = new Map<string, number>();
    for (const item of items) {
        const stem = getTitle(item)
            .replace(/^\s*\[[^\]]+\]\s*/g, '')
            .replace(/\s*\([^)]*\)\s*$/g, '')
            .replace(/^(?:Sprint Sync|Architecture Review|Release Readiness|On-Call Handoff):\s*/i, '')
            .trim()
            .toLowerCase();
        const count = stemCounts.get(stem) ?? 0;
        if (count < maxPerStem) {
            stemCounts.set(stem, count + 1);
            selected.push(item);
            if (selected.length >= limit) return selected;
        } else {
            overflow.push(item);
        }
    }
    for (const item of overflow) {
        if (selected.length >= limit) break;
        selected.push(item);
    }
    return selected;
}

/**
 * Builds a safe, broad FTS5 candidate expression from user prose.
 * We quote every token instead of passing raw FTS syntax through from the UI.
 */
export function semanticCandidateExpression(query: string, maxTerms = 12): string {
    const terms =
        query
            .normalize('NFKC')
            .toLowerCase()
            .match(/[\p{L}\p{N}_]{2,}/gu) ?? [];
    const unique = [...new Set(terms)].slice(0, Math.max(1, Math.min(maxTerms, 24)));
    return unique.map((term) => `"${term.replace(/"/g, '""')}"`).join(' OR ');
}

export function mergeCandidateIds(...groups: ReadonlyArray<ReadonlyArray<string>>): string[] {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const group of groups) {
        for (const id of group) {
            if (!id || seen.has(id)) continue;
            seen.add(id);
            result.push(id);
        }
    }
    return result;
}

/**
 * Three-band random-hyperplane locality-sensitive hashes for cosine retrieval.
 * Candidate generation is intentionally cheap; exact cosine scoring still decides rank.
 */
export function vectorBandBuckets(vector: readonly number[]): number[] {
    if (!vector.length || vector.some((value) => !Number.isFinite(value)))
        throw new Error('Cannot hash an empty or non-finite vector.');
    const buckets: number[] = [];
    for (let band = 0; band < 3; band += 1) {
        let bucket = 0;
        for (let bit = 0; bit < 16; bit += 1) {
            let state = (0x9e3779b9 ^ Math.imul(band + 1, 0x85ebca6b) ^ Math.imul(bit + 1, 0xc2b2ae35)) >>> 0;
            let projection = 0;
            for (let dimension = 0; dimension < vector.length; dimension += 1) {
                state ^= state << 13;
                state ^= state >>> 17;
                state ^= state << 5;
                projection += (state & 1 ? 1 : -1) * vector[dimension]!;
            }
            if (projection >= 0) bucket |= 1 << bit;
        }
        buckets.push(bucket);
    }
    return buckets;
}

/** Returns every bucket at Hamming distance <= maxDistance (up to 2 is 137 values). */
export function nearbyBucketValues(bucket: number, maxDistance = 2): number[] {
    if (!Number.isInteger(bucket) || bucket < 0 || bucket > 0xffff)
        throw new Error('Bucket must be a 16-bit unsigned integer.');
    if (!Number.isInteger(maxDistance) || maxDistance < 0 || maxDistance > 3)
        throw new Error('Bucket neighborhood distance must be between 0 and 3.');
    const result = [bucket];
    if (maxDistance >= 1) {
        for (let left = 0; left < 16; left += 1) {
            result.push(bucket ^ (1 << left));
            if (maxDistance >= 2) {
                for (let right = left + 1; right < 16; right += 1)
                    result.push(bucket ^ (1 << left) ^ (1 << right));
            }
        }
    }
    if (maxDistance >= 3) {
        for (let a = 0; a < 16; a += 1)
            for (let b = a + 1; b < 16; b += 1)
                for (let c = b + 1; c < 16; c += 1) result.push(bucket ^ (1 << a) ^ (1 << b) ^ (1 << c));
    }
    return result;
}
