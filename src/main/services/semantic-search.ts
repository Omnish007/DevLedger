import type Database from 'better-sqlite3';
import type { SearchResult } from '../../shared/contracts.js';
import {
    cosineSimilarity,
    cosineSimilarityInt8,
    semanticCandidateExpression,
    mergeCandidateIds,
    vectorBandBuckets,
    nearbyBucketValues,
} from '../../domain/vector-search.ts';
import { parseSearchQuery } from '../../domain/search-query.ts';
import { formatTextForEmbeddingModel } from './ai-models.ts';
import { readAppSettingJson } from './app-settings-store.ts';
import type { EmbeddingAdapter } from './embeddings.ts';

const LIVE_SOURCE_GUARD = `(
  (sc.source_type = 'note' AND EXISTS (SELECT 1 FROM notes n WHERE n.id = sc.source_id AND n.locked = 0 AND n.deleted_at IS NULL))
  OR (sc.source_type = 'document' AND EXISTS (SELECT 1 FROM documents d WHERE d.id = sc.source_id AND d.deleted_at IS NULL AND d.is_encrypted = 0 AND d.status = 'indexed'))
  OR (sc.source_type = 'project' AND EXISTS (SELECT 1 FROM projects p WHERE p.id = sc.source_id AND p.deleted_at IS NULL))
  OR (sc.source_type = 'task' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = sc.source_id AND t.deleted_at IS NULL))
  OR (sc.source_type = 'contact' AND EXISTS (SELECT 1 FROM contacts c WHERE c.id = sc.source_id AND c.deleted_at IS NULL))
)`;

export interface ScoredSemanticResult {
    result: SearchResult;
    score: number;
    matchedContent: string;
}

export class SemanticSearchService {
    private readonly db: Database.Database;
    private readonly embeddingAdapter: EmbeddingAdapter;

    constructor(db: Database.Database, embeddingAdapter: EmbeddingAdapter) {
        this.db = db;
        this.embeddingAdapter = embeddingAdapter;
    }

    hasActiveIndex(): boolean {
        const count = this.db
            .prepare(
                `SELECT count(*) AS total FROM app_settings
                 WHERE key IN ('ai.semantic.activeModel', 'ai.semantic.activeGeneration')`,
            )
            .get() as { total: number };
        return Number(count.total) === 2;
    }

    private ensureVectorBuckets(model: string, generation: string): void {
        const select = this.db.prepare(`
      SELECT sc.id, sc.vector_json, sc.vector_blob FROM semantic_chunks sc
      WHERE sc.model = ? AND sc.generation_id = ?
        AND NOT EXISTS (SELECT 1 FROM semantic_vector_buckets vb WHERE vb.chunk_id = sc.id)
      ORDER BY sc.id LIMIT 2_000
    `);
        const insert = this.db.prepare(
            'INSERT OR IGNORE INTO semantic_vector_buckets (chunk_id, band, bucket) VALUES (?, ?, ?)',
        );
        while (true) {
            const missing = select.all(model, generation) as Array<{
                id: string;
                vector_json: string;
                vector_blob: Uint8Array | null;
            }>;
            if (!missing.length) break;
            this.db
                .transaction(() => {
                    for (const row of missing) {
                        try {
                            let vector: number[];
                            if (row.vector_blob instanceof Uint8Array && row.vector_blob.byteLength > 0) {
                                const int8 = new Int8Array(
                                    row.vector_blob.buffer,
                                    row.vector_blob.byteOffset,
                                    row.vector_blob.byteLength,
                                );
                                vector = Array.from(int8);
                            } else {
                                vector = JSON.parse(row.vector_json) as number[];
                            }
                            vectorBandBuckets(vector).forEach((bucket, band) =>
                                insert.run(row.id, band, bucket),
                            );
                            if (vector.length === 0) throw new Error('empty vector');
                        } catch {
                            insert.run(row.id, 0, 0);
                            insert.run(row.id, 1, 0);
                            insert.run(row.id, 2, 0);
                        }
                    }
                })
                .immediate();
        }
    }

    async semanticSearch(
        query: string,
        projectId?: string | null,
        signal?: AbortSignal,
    ): Promise<SearchResult[]> {
        const scored = await this.semanticSearchScored(query, projectId, signal);
        return scored.map((entry) => entry.result);
    }

    async semanticSearchScored(
        query: string,
        projectId?: string | null,
        signal?: AbortSignal,
    ): Promise<ScoredSemanticResult[]> {
        signal?.throwIfAborted();
        const normalized = query.trim().replace(/\s+/g, ' ');
        if (!normalized || normalized.length > 500)
            throw new Error('Enter a search query of 1–500 characters.');
        const filters = parseSearchQuery(normalized);
        if (!filters.text)
            throw new Error('Add a text phrase for semantic search; structured filters alone use FTS5.');
        const configuredModel = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeModel');
        const configuredGeneration = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeGeneration');
        if (
            typeof configuredModel !== 'string' ||
            !configuredModel ||
            typeof configuredGeneration !== 'string' ||
            !configuredGeneration
        )
            throw new Error('Build the local semantic index in Settings before enabling semantic search.');
        const model = configuredModel;
        const generation = configuredGeneration;
        this.ensureVectorBuckets(model, generation);
        const formattedQuery = formatTextForEmbeddingModel(filters.text, model, 'query');
        const [queryVector] = await this.embeddingAdapter.embed([formattedQuery], model, signal);
        signal?.throwIfAborted();
        if (!queryVector) throw new Error('The embedding model did not return a query vector.');

        let scopedProjectId = projectId ?? null;
        if (filters.project) {
            const exact = this.db
                .prepare(
                    'SELECT id FROM projects WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL LIMIT 2',
                )
                .all(filters.project) as Array<{ id: string }>;
            const matches = exact.length
                ? exact
                : (this.db
                      .prepare(
                          "SELECT id FROM projects WHERE name LIKE ? ESCAPE '\\' AND deleted_at IS NULL ORDER BY name LIMIT 3",
                      )
                      .all(`%${filters.project.replace(/[\\%_]/g, '\\$&')}%`) as Array<{ id: string }>);
            if (matches.length !== 1 || (scopedProjectId && scopedProjectId !== matches[0]!.id)) return [];
            scopedProjectId = matches[0]!.id;
        }
        const clauses = ['sc.model = ?', 'sc.generation_id = ?', LIVE_SOURCE_GUARD];
        const params: unknown[] = [model, generation];
        if (scopedProjectId) {
            clauses.push(`(sc.project_id = ? OR (sc.source_type = 'contact' AND EXISTS (
        SELECT 1 FROM project_contacts pc WHERE pc.contact_id = sc.source_id AND pc.project_id = ?
      )))`);
            params.push(scopedProjectId, scopedProjectId);
        }
        if (filters.entityType) {
            clauses.push('sc.source_type = ?');
            params.push(filters.entityType);
        }
        if (filters.extension) {
            clauses.push(
                `sc.source_type = 'document' AND EXISTS (SELECT 1 FROM documents d WHERE d.id = sc.source_id AND d.extension = ? AND d.deleted_at IS NULL AND d.is_encrypted = 0 AND d.status = 'indexed')`,
            );
            params.push(filters.extension);
        }
        if (filters.tag) {
            clauses.push(
                `EXISTS (SELECT 1 FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = sc.source_type AND et.entity_id = sc.source_id AND t.name = ? COLLATE NOCASE)`,
            );
            params.push(filters.tag);
        }
        if (filters.after) {
            clauses.push('sc.source_updated_at >= ?');
            params.push(`${filters.after}T00:00:00.000Z`);
        }
        if (filters.before) {
            clauses.push('sc.source_updated_at < ?');
            params.push(`${filters.before}T00:00:00.000Z`);
        }
        if (filters.status) {
            const statusPredicate =
                filters.status === 'blocked'
                    ? "status = 'blocked'"
                    : filters.status === 'completed'
                      ? "status = 'completed'"
                      : filters.status === 'in_progress'
                        ? "status = 'in_progress'"
                        : "status NOT IN ('completed', 'cancelled') AND ((due_date IS NOT NULL AND due_date < date('now', 'localtime')) OR (due_date IS NULL AND due_at IS NOT NULL AND due_at < ?))";
            clauses.push(
                `sc.source_type = 'task' AND EXISTS (SELECT 1 FROM tasks t WHERE t.id = sc.source_id AND t.deleted_at IS NULL AND ${statusPredicate})`,
            );
            if (filters.status === 'overdue') params.push(new Date().toISOString());
        }

        const totalScopedRow = this.db
            .prepare(`SELECT count(*) AS total FROM semantic_chunks sc WHERE ${clauses.join(' AND ')}`)
            .get(...params) as { total: number };
        const totalScoped = Number(totalScopedRow.total);
        if (!totalScoped) return [];

        let rows: Iterable<Record<string, unknown>>;
        if (totalScoped <= 25_000) {
            // Binary Int8 BLOB exact scan eliminates LSH quantization misses on large multi-year workspaces.
            rows = this.db
                .prepare(
                    `SELECT sc.source_type, sc.source_id, sc.project_id, sc.title, sc.content, sc.excerpt, sc.source_updated_at, sc.dimensions, sc.vector_json, sc.vector_blob, sc.vector_norm
                     FROM semantic_chunks sc WHERE ${clauses.join(' AND ')}`,
                )
                .iterate(...params) as Iterable<Record<string, unknown>>;
        } else {
            const candidateIds: string[][] = [];
            const bandHashes = vectorBandBuckets(queryVector);
            const bandClauses: string[] = [];
            const bandParams: number[] = [];
            bandHashes.forEach((hash, band) => {
                const nearby = nearbyBucketValues(hash, 2);
                bandClauses.push(`(band = ? AND bucket IN (${nearby.map(() => '?').join(',')}))`);
                bandParams.push(band, ...nearby);
            });
            const vectorCandidates = this.db
                .prepare(
                    `SELECT sc.id, count(*) AS matches
                     FROM semantic_vector_buckets vb INDEXED BY semantic_vector_bucket_lookup_idx
                     JOIN semantic_chunks sc ON sc.id = vb.chunk_id
                     WHERE (${bandClauses.join(' OR ')}) AND ${clauses.join(' AND ')}
                     GROUP BY sc.id ORDER BY matches DESC, sc.indexed_at DESC LIMIT 6_000`,
                )
                .all(...bandParams, ...params) as Array<{ id: string }>;
            candidateIds.push(vectorCandidates.map((item) => String(item.id)));

            const ftsExpression = semanticCandidateExpression(filters.text);
            if (ftsExpression) {
                try {
                    const lexicalCandidates = this.db
                        .prepare(
                            `SELECT sc.id FROM semantic_chunk_search
                             JOIN semantic_chunks sc ON sc.id = semantic_chunk_search.chunk_id
                             WHERE semantic_chunk_search MATCH ? AND ${clauses.join(' AND ')}
                             ORDER BY bm25(semantic_chunk_search) LIMIT 1_500`,
                        )
                        .all(ftsExpression, ...params) as Array<{ id: string }>;
                    candidateIds.push(lexicalCandidates.map((item) => String(item.id)));
                } catch {
                    /* keep vector candidates */
                }
            }
            const recentCandidates = this.db
                .prepare(
                    `SELECT sc.id FROM semantic_chunks sc WHERE ${clauses.join(' AND ')}
                     ORDER BY indexed_at DESC LIMIT 1_000`,
                )
                .all(...params) as Array<{ id: string }>;
            candidateIds.push(recentCandidates.map((item) => String(item.id)));
            const selectedIds = mergeCandidateIds(...candidateIds).slice(0, 8_000);
            if (!selectedIds.length) return [];
            const placeholders = selectedIds.map(() => '?').join(',');
            rows = this.db
                .prepare(
                    `SELECT sc.source_type, sc.source_id, sc.project_id, sc.title, sc.content, sc.excerpt, sc.source_updated_at, sc.dimensions, sc.vector_json, sc.vector_blob, sc.vector_norm
                     FROM semantic_chunks sc
                     WHERE ${clauses.join(' AND ')} AND sc.id IN (${placeholders})`,
                )
                .iterate(...params, ...selectedIds) as Iterable<Record<string, unknown>>;
        }

        const queryNorm = Math.hypot(...queryVector);
        const best = new Map<string, ScoredSemanticResult>();
        let inspectedCount = 0;
        let dimensionMismatchCount = 0;
        for (const row of rows) {
            inspectedCount += 1;
            if (Number(row['dimensions']) !== queryVector.length) {
                dimensionMismatchCount += 1;
                continue;
            }
            let score = Number.NEGATIVE_INFINITY;
            const blob = row['vector_blob'];
            const norm = Number(row['vector_norm']);
            if (blob instanceof Uint8Array && norm > 0) {
                score = cosineSimilarityInt8(queryVector, queryNorm, blob, norm);
            } else {
                try {
                    const vector = JSON.parse(String(row['vector_json'])) as number[];
                    score = cosineSimilarity(queryVector, vector);
                } catch {
                    continue;
                }
            }
            if (!Number.isFinite(score)) continue;
            const type = String(row['source_type']) as SearchResult['type'];
            const id = String(row['source_id']);
            const key = `${type}:${id}`;
            if ((best.get(key)?.score ?? Number.NEGATIVE_INFINITY) >= score) continue;
            best.set(key, {
                score,
                matchedContent: String(row['content'] ?? ''),
                result: {
                    id,
                    type,
                    title: String(row['title']),
                    excerpt: String(row['excerpt']),
                    projectId: row['project_id'] ? String(row['project_id']) : null,
                    updatedAt: String(row['source_updated_at']),
                },
            });
        }
        if (inspectedCount > 0 && dimensionMismatchCount === inspectedCount) {
            throw new Error(
                'The active semantic index vector dimensions do not match the embedding model. Rebuild the semantic index in Settings.',
            );
        }
        const ranked = [...best.values()].sort((a, b) => b.score - a.score);
        if (!ranked.length) return [];
        const bestScore = ranked[0]!.score;
        if (bestScore < 0.25) return [];
        if (ranked.length >= 25 && bestScore < 0.7) {
            const top20Score = ranked[19]!.score;
            const medianScore = ranked[Math.floor(ranked.length / 2)]!.score;
            if (bestScore - top20Score < 0.015 && bestScore - medianScore < 0.055) return [];
        }
        const minKeepScore = Math.max(0.25, bestScore * 0.72);
        const filtered = ranked.filter((item) => item.score >= minKeepScore);
        // Time-aware recency prior (Grofsky et al., 2025): gentle tie-breaker unless user targets explicit dates.
        const applyRecencyPrior =
            !filters.after && !filters.before && !/\b(?:19|20)\d{2}\b/.test(filters.text);
        if (applyRecencyPrior) {
            const nowMs = Date.now();
            const halfLifeDays = 365;
            const lambda = Math.LN2 / halfLifeDays;
            for (const item of filtered) {
                const updatedMs = Date.parse(item.result.updatedAt);
                if (!Number.isFinite(updatedMs)) continue;
                const ageDays = Math.max(0, (nowMs - updatedMs) / 86_400_000);
                item.score = item.score * (1 + 0.05 * Math.exp(-lambda * ageDays));
            }
            filtered.sort((a, b) => b.score - a.score);
        }
        return filtered.slice(0, 40);
    }
}
