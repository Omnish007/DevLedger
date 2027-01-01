import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { SearchResult, SemanticIndexReport, SemanticVectorStats } from '../../shared/contracts.js';
import { SEMANTIC_CHUNK_SEARCH_TRIGGERS } from '../database/fts-schema.ts';
import { stripHtmlToPlainText } from '../../domain/html-text.ts';
import { quantizeInt8Vector, splitIntoChunks, vectorBandBuckets } from '../../domain/vector-search.ts';
import {
    formatTextForEmbeddingModel,
    getEmbeddingModelMaxChunkChars,
    resolveEmbeddingModel,
} from './ai-models.ts';
import { readAppSettingJson, writeAppSetting } from './app-settings-store.ts';
import type { EmbeddingAdapter } from './embeddings.ts';

interface EmbeddingServiceStatus {
    available: boolean;
    models: string[];
    error: string | null;
}

interface KnowledgeSourceRow {
    source_type: SearchResult['type'];
    source_id: string;
    project_id: string | null;
    project_name: string | null;
    tags: string | null;
    title: string;
    body: string;
    source_updated_at: string;
}

interface PendingChunk extends KnowledgeSourceRow {
    chunk_index: number;
    content: string;
    content_hash: string;
}

const UNIFIED_KNOWLEDGE_SOURCES_SQL = `
  SELECT 'project' AS source_type, p.id AS source_id, p.id AS project_id, p.name AS project_name,
    (SELECT group_concat(t.name, ', ') FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'project' AND et.entity_id = p.id) AS tags,
    p.name AS title,
    trim(
      'Status: ' || p.status || ' (' || p.type || ')' || char(10) ||
      p.description || char(10) ||
      coalesce(
        (
          SELECT 'Team: ' || group_concat(c.name || ' (' || pc.relationship_role || ')', ', ')
          FROM project_contacts pc JOIN contacts c ON c.id = pc.contact_id
          WHERE pc.project_id = p.id AND c.deleted_at IS NULL
        ),
        ''
      )
    ) AS body,
    p.updated_at AS source_updated_at
  FROM projects p WHERE p.deleted_at IS NULL
  UNION ALL
  SELECT 'contact', c.id, NULL, NULL,
    (SELECT group_concat(t.name, ', ') FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'contact' AND et.entity_id = c.id),
    c.name,
    trim(
      c.company || char(10) || c.role || char(10) || c.email || char(10) || c.phone || char(10) || c.notes || char(10) ||
      replace(replace(replace(c.custom_attributes_json, '{', ''), '}', ''), '"', '')
    ),
    c.updated_at
  FROM contacts c WHERE c.deleted_at IS NULL
  UNION ALL
  SELECT 'note', n.id, n.project_id,
    (SELECT p.name FROM projects p WHERE p.id = n.project_id AND p.deleted_at IS NULL),
    (SELECT group_concat(t.name, ', ') FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'note' AND et.entity_id = n.id),
    n.title, n.content, n.updated_at
  FROM notes n WHERE n.locked = 0 AND n.deleted_at IS NULL
  UNION ALL
  SELECT 'task', t.id, t.project_id,
    (SELECT p.name FROM projects p WHERE p.id = t.project_id AND p.deleted_at IS NULL),
    (SELECT group_concat(tg.name, ', ') FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id WHERE et.entity_type = 'task' AND et.entity_id = t.id),
    t.title,
    trim(
      'Status: ' || replace(t.status, '_', ' ') || ', Priority: ' || t.priority ||
      CASE WHEN t.due_date IS NOT NULL THEN ', Due: ' || t.due_date ELSE '' END ||
      coalesce((SELECT ', Parent: ' || pt.title FROM tasks pt WHERE pt.id = t.parent_id AND pt.deleted_at IS NULL), '') ||
      coalesce((SELECT ', Logged: ' || round(sum(te.duration_seconds) / 3600.0, 1) || 'h' FROM time_entries te WHERE te.task_id = t.id AND te.duration_seconds IS NOT NULL HAVING sum(te.duration_seconds) > 0), '') ||
      char(10) ||
      t.description || char(10) ||
      coalesce(
        (
          SELECT group_concat(
            trim(tb.reason || coalesce((SELECT ' waiting on ' || c.name FROM contacts c WHERE c.id = tb.waiting_contact_id AND c.deleted_at IS NULL), '') || CASE WHEN tb.resolution_note <> '' THEN ' ' || tb.resolution_note ELSE '' END),
            char(10)
          )
          FROM task_blockers tb WHERE tb.task_id = t.id
        ),
        ''
      ) || char(10) ||
      coalesce(
        (
          SELECT 'Work log: ' || group_concat(te.note, ' | ')
          FROM (SELECT note FROM time_entries WHERE task_id = t.id AND trim(note) <> '' ORDER BY started_at DESC LIMIT 4) te
        ),
        ''
      )
    ),
    t.updated_at
  FROM tasks t WHERE t.deleted_at IS NULL
  UNION ALL
  SELECT 'document', d.id, d.project_id,
    (SELECT p.name FROM projects p WHERE p.id = d.project_id AND p.deleted_at IS NULL),
    (SELECT group_concat(t.name, ', ') FROM entity_tags et JOIN tags t ON t.id = et.tag_id WHERE et.entity_type = 'document' AND et.entity_id = d.id),
    d.title,
    trim('File: ' || d.original_name || char(10) || d.extracted_text),
    d.updated_at
  FROM documents d WHERE d.status = 'indexed' AND d.deleted_at IS NULL AND d.is_encrypted = 0
`;

export class SemanticIndexer {
    private readonly db: Database.Database;
    private readonly embeddingAdapter: EmbeddingAdapter;
    private readonly getStatus: () => Promise<EmbeddingServiceStatus>;
    private operationQueue: Promise<void> = Promise.resolve();
    private clearEpoch = 0;
    private activeAbortController: AbortController | null = null;

    constructor(
        db: Database.Database,
        embeddingAdapter: EmbeddingAdapter,
        getStatus: () => Promise<EmbeddingServiceStatus>,
    ) {
        this.db = db;
        this.embeddingAdapter = embeddingAdapter;
        this.getStatus = getStatus;
    }

    private async enqueueIndexOperation<T>(
        signal: AbortSignal | undefined,
        operation: (effectiveSignal: AbortSignal, startClearEpoch: number) => Promise<T>,
    ): Promise<T> {
        signal?.throwIfAborted();
        const enqueuedClearEpoch = this.clearEpoch;
        const previous = this.operationQueue;
        let release!: () => void;
        this.operationQueue = new Promise<void>((resolve) => {
            release = resolve;
        });
        await previous;
        const runController = new AbortController();
        this.activeAbortController = runController;
        const effectiveSignal = signal
            ? AbortSignal.any([signal, runController.signal])
            : runController.signal;
        try {
            if (this.clearEpoch !== enqueuedClearEpoch) {
                throw new Error('Semantic index was cleared.');
            }
            effectiveSignal.throwIfAborted();
            return await operation(effectiveSignal, enqueuedClearEpoch);
        } finally {
            if (this.activeAbortController === runController) {
                this.activeAbortController = null;
            }
            release();
        }
    }

    private buildEligibilityStatements(): Record<SearchResult['type'], Database.Statement> {
        return {
            note: this.db.prepare(
                'SELECT 1 FROM notes WHERE id = ? AND locked = 0 AND deleted_at IS NULL AND updated_at = ?',
            ),
            document: this.db.prepare(
                "SELECT 1 FROM documents WHERE id = ? AND status = 'indexed' AND deleted_at IS NULL AND is_encrypted = 0 AND updated_at = ?",
            ),
            project: this.db.prepare(
                'SELECT 1 FROM projects WHERE id = ? AND deleted_at IS NULL AND updated_at = ?',
            ),
            contact: this.db.prepare(
                'SELECT 1 FROM contacts WHERE id = ? AND deleted_at IS NULL AND updated_at = ?',
            ),
            task: this.db.prepare(
                'SELECT 1 FROM tasks WHERE id = ? AND deleted_at IS NULL AND updated_at = ?',
            ),
        };
    }

    private formatSourceText(source: KnowledgeSourceRow): string {
        const rawBody = String(source.body ?? '').slice(0, 500_000);
        const body = source.source_type === 'note' ? stripHtmlToPlainText(rawBody) : rawBody;
        return `${String(source.title).trim()}\n\n${body}`.trim();
    }

    private formatChunkForEmbedding(item: PendingChunk, model: string): string {
        const contextParts = [
            item.project_name ? `Project: ${item.project_name}` : '',
            `Type: ${item.source_type}`,
            item.tags ? `Tags: ${item.tags}` : '',
            item.source_updated_at ? `Date: ${item.source_updated_at.slice(0, 10)}` : '',
        ].filter(Boolean);
        const contextualized = `[${contextParts.join(' | ')}]\n${item.content}`;
        return formatTextForEmbeddingModel(contextualized, model, 'document', item.title);
    }

    private saveSetting(key: string, value: unknown): void {
        writeAppSetting(this.db, key, value);
    }

    private insertChunkStatements() {
        const insert = this.db.prepare(`INSERT INTO semantic_chunks
      (id, source_type, source_id, project_id, chunk_index, title, content, excerpt, source_updated_at,
       content_hash, model, generation_id, dimensions, vector_json, vector_blob, vector_norm, indexed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        const insertBucket = this.db.prepare(
            'INSERT INTO semantic_vector_buckets (chunk_id, band, bucket) VALUES (?, ?, ?)',
        );
        return { insert, insertBucket };
    }

    /** Build a new generation off to the side, then atomically switch active generation after every batch succeeds. */
    async indexLocalKnowledge(
        signal?: AbortSignal,
        onProgress?: (progress: { sources: number; chunks: number; phase: string }) => void,
    ): Promise<SemanticIndexReport> {
        return this.enqueueIndexOperation(signal, async (effectiveSignal, startClearEpoch) => {
            const status = await this.getStatus();
            if (this.clearEpoch !== startClearEpoch) {
                throw new Error('Semantic index was cleared.');
            }
            effectiveSignal.throwIfAborted();
            if (!status.available)
                throw new Error(`Ollama is unavailable (${status.error ?? 'connection failed'}).`);
            const { model } = resolveEmbeddingModel(this.db, status.models);
            if (!status.models.includes(model))
                throw new Error(
                    `Embedding model “${model}” is not installed. Pull it in Ollama or change ai.embeddingModel in Settings.`,
                );
            const generation = randomUUID();
            const startedAt = new Date().toISOString();
            this.saveSetting('ai.semantic.progress', {
                status: 'indexing',
                model,
                generation,
                chunks: 0,
                startedAt,
            });

            const sources = this.db.prepare(UNIFIED_KNOWLEDGE_SOURCES_SQL).all() as KnowledgeSourceRow[];
            const pending: PendingChunk[] = [];
            let sourceCount = 0;
            let chunkCount = 0;
            let dimensions = 0;
            const { insert, insertBucket } = this.insertChunkStatements();
            const eligibilityStmts = this.buildEligibilityStatements();
            const deleteStaleForSource = this.db.prepare(
                'DELETE FROM semantic_chunks WHERE source_type = ? AND source_id = ? AND generation_id = ?',
            );

            const maxChunkChars = getEmbeddingModelMaxChunkChars(model);
            const persistBatch = async (flushAll = false): Promise<void> => {
                while (pending.length >= 16 || (flushAll && pending.length > 0)) {
                    const batch = pending.splice(0, 16);
                    effectiveSignal.throwIfAborted();
                    if (this.clearEpoch !== startClearEpoch) {
                        throw new Error('Semantic index was cleared.');
                    }
                    const vectors = await this.embeddingAdapter.embed(
                        batch.map((item) => this.formatChunkForEmbedding(item, model)),
                        model,
                        effectiveSignal,
                    );
                    effectiveSignal.throwIfAborted();
                    if (vectors.length !== batch.length)
                        throw new Error('The embedding adapter returned an invalid batch size.');
                    const timestamp = new Date().toISOString();
                    let insertedCount = 0;
                    const eligibilityCache = new Map<string, boolean>();
                    this.db.exec('BEGIN IMMEDIATE');
                    try {
                        if (this.clearEpoch !== startClearEpoch) {
                            throw new Error('Semantic index was cleared during indexing.');
                        }
                        effectiveSignal.throwIfAborted();
                        for (let index = 0; index < batch.length; index += 1) {
                            const item = batch[index]!;
                            const vector = vectors[index]!;
                            if (dimensions && vector.length !== dimensions)
                                throw new Error('Embedding model returned inconsistent vector dimensions.');
                            dimensions = vector.length;
                            const sourceKey = `${item.source_type}:${item.source_id}`;
                            let eligible = eligibilityCache.get(sourceKey);
                            if (eligible === undefined) {
                                eligible = Boolean(
                                    eligibilityStmts[item.source_type].get(
                                        item.source_id,
                                        item.source_updated_at,
                                    ),
                                );
                                eligibilityCache.set(sourceKey, eligible);
                                if (!eligible) {
                                    deleteStaleForSource.run(item.source_type, item.source_id, generation);
                                }
                            }
                            if (!eligible) continue;
                            const chunkId = randomUUID();
                            const quantized = quantizeInt8Vector(vector);
                            insert.run(
                                chunkId,
                                item.source_type,
                                item.source_id,
                                item.project_id,
                                item.chunk_index,
                                item.title,
                                item.content,
                                item.content.slice(0, 320),
                                item.source_updated_at,
                                item.content_hash,
                                model,
                                generation,
                                vector.length,
                                '[]',
                                quantized.bytes,
                                quantized.norm,
                                timestamp,
                            );
                            vectorBandBuckets(vector).forEach((bucket, band) =>
                                insertBucket.run(chunkId, band, bucket),
                            );
                            insertedCount += 1;
                        }
                        this.db.exec('COMMIT');
                    } catch (error) {
                        this.db.exec('ROLLBACK');
                        throw error;
                    }
                    chunkCount += insertedCount;
                    if (this.clearEpoch === startClearEpoch) {
                        this.saveSetting('ai.semantic.progress', {
                            status: 'indexing',
                            model,
                            generation,
                            sources: sourceCount,
                            chunks: chunkCount,
                            startedAt,
                        });
                        onProgress?.({ sources: sourceCount, chunks: chunkCount, phase: 'embedding' });
                    }
                }
            };

            try {
                for (const source of sources) {
                    effectiveSignal.throwIfAborted();
                    if (this.clearEpoch !== startClearEpoch) {
                        throw new Error('Semantic index was cleared.');
                    }
                    const text = this.formatSourceText(source);
                    if (!text) continue;
                    const chunks = splitIntoChunks(text, 400, 60, maxChunkChars);
                    if (!chunks.length) continue;
                    sourceCount += 1;
                    const contentHash = createHash('sha256').update(text).digest('hex');
                    chunks.forEach((content, chunkIndex) =>
                        pending.push({
                            ...source,
                            chunk_index: chunkIndex,
                            content,
                            content_hash: contentHash,
                        }),
                    );
                    if (pending.length >= 16) await persistBatch(false);
                    if (chunkCount + pending.length > 100_000)
                        throw new Error(
                            'The semantic index exceeds the 100,000 chunk safety limit. Narrow your data set or use FTS5 for this workspace.',
                        );
                    if (sourceCount % 100 === 0)
                        onProgress?.({
                            sources: sourceCount,
                            chunks: chunkCount + pending.length,
                            phase: 'collecting',
                        });
                }
                await persistBatch(true);
                effectiveSignal.throwIfAborted();
                if (this.clearEpoch !== startClearEpoch) {
                    throw new Error('Semantic index was cleared.');
                }
                if (!chunkCount)
                    throw new Error('No eligible unlocked text records were found for semantic indexing.');
                const completedAt = new Date().toISOString();
                const report = { model, sources: sourceCount, chunks: chunkCount, completedAt };
                this.db.exec('BEGIN IMMEDIATE');
                try {
                    if (this.clearEpoch !== startClearEpoch) {
                        throw new Error('Semantic index was cleared during indexing.');
                    }
                    effectiveSignal.throwIfAborted();
                    this.saveSetting('ai.semantic.activeGeneration', generation);
                    this.saveSetting('ai.semantic.activeModel', model);
                    this.saveSetting('ai.semantic.indexedAt', completedAt);
                    // Drop the per-row UNINDEXED FTS5 delete trigger so bulk purging old generations runs in O(N), not O(N^2).
                    this.db.exec('DROP TRIGGER IF EXISTS semantic_chunk_search_delete');
                    try {
                        this.db
                            .prepare(
                                'DELETE FROM semantic_vector_buckets WHERE chunk_id IN (SELECT id FROM semantic_chunks WHERE generation_id <> ?)',
                            )
                            .run(generation);
                        this.db
                            .prepare(
                                'DELETE FROM semantic_chunk_search WHERE chunk_id IN (SELECT id FROM semantic_chunks WHERE generation_id <> ?)',
                            )
                            .run(generation);
                        this.db
                            .prepare('DELETE FROM semantic_chunks WHERE generation_id <> ?')
                            .run(generation);
                    } finally {
                        this.db.exec(SEMANTIC_CHUNK_SEARCH_TRIGGERS[1]!);
                    }
                    this.saveSetting('ai.semantic.progress', { status: 'complete', ...report });
                    this.db.exec('COMMIT');
                } catch (error) {
                    this.db.exec('ROLLBACK');
                    throw error;
                }
                return report;
            } catch (error) {
                if (this.clearEpoch === startClearEpoch) {
                    const message =
                        error instanceof Error ? error.message.slice(0, 1000) : 'Semantic indexing failed.';
                    this.saveSetting('ai.semantic.progress', {
                        status: 'failed',
                        model,
                        generation,
                        sources: sourceCount,
                        chunks: chunkCount,
                        error: message,
                        failedAt: new Date().toISOString(),
                    });
                }
                this.db.prepare('DELETE FROM semantic_chunks WHERE generation_id = ?').run(generation);
                throw error;
            }
        });
    }

    /** Incrementally embed records added or modified, and remove orphaned/locked/deleted records. */
    async syncMissingSources(signal?: AbortSignal): Promise<{ syncedSources: number; syncedChunks: number }> {
        return this.enqueueIndexOperation(signal, async (effectiveSignal, startClearEpoch) => {
            const activeModel = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeModel');
            const activeGeneration = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeGeneration');
            if (
                typeof activeModel !== 'string' ||
                !activeModel ||
                typeof activeGeneration !== 'string' ||
                !activeGeneration
            ) {
                return { syncedSources: 0, syncedChunks: 0 };
            }
            const model = activeModel;
            const generation = activeGeneration;

            this.db
                .prepare(
                    `DELETE FROM semantic_chunks
                     WHERE model = ? AND generation_id = ?
                       AND NOT EXISTS (
                         SELECT 1 FROM (${UNIFIED_KNOWLEDGE_SOURCES_SQL}) src
                         WHERE src.source_type = semantic_chunks.source_type
                           AND src.source_id = semantic_chunks.source_id
                       )`,
                )
                .run(model, generation);

            const BATCH_SOURCE_LIMIT = 80;
            const selectMissingStmt = this.db.prepare(
                `SELECT src.* FROM (${UNIFIED_KNOWLEDGE_SOURCES_SQL}) src
                 WHERE trim(coalesce(src.title, '') || coalesce(src.body, '')) <> ''
                   AND (
                     NOT EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = src.source_type
                         AND sc.source_id = src.source_id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                     )
                     OR EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = src.source_type
                         AND sc.source_id = src.source_id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                         AND sc.source_updated_at <> src.source_updated_at
                     )
                   )
                   AND (src.source_type > ? OR (src.source_type = ? AND src.source_id > ?))
                 ORDER BY src.source_type ASC, src.source_id ASC
                 LIMIT ?`,
            );

            const maxChunkChars = getEmbeddingModelMaxChunkChars(model);
            const groupedBySource = new Map<string, PendingChunk[]>();
            let lastType = '';
            let lastId = '';
            let exhausted = false;
            while (groupedBySource.size < BATCH_SOURCE_LIMIT && !exhausted) {
                effectiveSignal.throwIfAborted();
                if (this.clearEpoch !== startClearEpoch) {
                    throw new Error('Semantic index was cleared.');
                }
                const missingRows = selectMissingStmt.all(
                    model,
                    generation,
                    model,
                    generation,
                    lastType,
                    lastType,
                    lastId,
                    BATCH_SOURCE_LIMIT,
                ) as KnowledgeSourceRow[];
                if (!missingRows.length) {
                    exhausted = true;
                    break;
                }
                for (const source of missingRows) {
                    lastType = source.source_type;
                    lastId = source.source_id;
                    effectiveSignal.throwIfAborted();
                    const text = this.formatSourceText(source);
                    if (!text) continue;
                    const chunks = splitIntoChunks(text, 400, 60, maxChunkChars);
                    if (!chunks.length) continue;
                    const contentHash = createHash('sha256').update(text).digest('hex');
                    const sourceKey = `${source.source_type}:${source.source_id}`;
                    groupedBySource.set(
                        sourceKey,
                        chunks.map((content, chunkIndex) => ({
                            ...source,
                            chunk_index: chunkIndex,
                            content,
                            content_hash: contentHash,
                        })),
                    );
                    if (groupedBySource.size >= BATCH_SOURCE_LIMIT) break;
                }
                if (missingRows.length < BATCH_SOURCE_LIMIT) exhausted = true;
            }

            const pending = [...groupedBySource.values()].flat();
            if (!pending.length) return { syncedSources: 0, syncedChunks: 0 };

            const vectorsByItem: number[][] = [];
            for (let offset = 0; offset < pending.length; offset += 16) {
                effectiveSignal.throwIfAborted();
                if (this.clearEpoch !== startClearEpoch) {
                    throw new Error('Semantic index was cleared.');
                }
                const batch = pending.slice(offset, offset + 16);
                const vectors = await this.embeddingAdapter.embed(
                    batch.map((item) => this.formatChunkForEmbedding(item, model)),
                    model,
                    effectiveSignal,
                );
                effectiveSignal.throwIfAborted();
                if (vectors.length !== batch.length)
                    throw new Error('The embedding adapter returned an invalid batch size.');
                vectorsByItem.push(...vectors);
            }

            const { insert, insertBucket } = this.insertChunkStatements();
            const eligibilityStmts = this.buildEligibilityStatements();
            const del = this.db.prepare(
                'DELETE FROM semantic_chunks WHERE source_type = ? AND source_id = ? AND model = ? AND generation_id = ?',
            );
            const timestamp = new Date().toISOString();
            let cursor = 0;
            let persistedSources = 0;
            let persistedChunks = 0;
            this.db.exec('BEGIN IMMEDIATE');
            try {
                if (this.clearEpoch !== startClearEpoch) {
                    throw new Error('Semantic index was cleared during sync.');
                }
                effectiveSignal.throwIfAborted();
                const currentModel = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeModel');
                const currentGeneration = readAppSettingJson<unknown>(
                    this.db,
                    'ai.semantic.activeGeneration',
                );
                if (currentModel !== model || currentGeneration !== generation) {
                    throw new Error('Active semantic index generation changed during sync.');
                }
                for (const sourceChunks of groupedBySource.values()) {
                    const first = sourceChunks[0]!;
                    const startCursor = cursor;
                    cursor += sourceChunks.length;
                    del.run(first.source_type, first.source_id, model, generation);
                    const eligible = Boolean(
                        eligibilityStmts[first.source_type].get(first.source_id, first.source_updated_at),
                    );
                    if (!eligible) continue;
                    persistedSources += 1;
                    for (let idx = 0; idx < sourceChunks.length; idx += 1) {
                        const item = sourceChunks[idx]!;
                        const vector = vectorsByItem[startCursor + idx]!;
                        const chunkId = randomUUID();
                        const quantized = quantizeInt8Vector(vector);
                        insert.run(
                            chunkId,
                            item.source_type,
                            item.source_id,
                            item.project_id,
                            item.chunk_index,
                            item.title,
                            item.content,
                            item.content.slice(0, 320),
                            item.source_updated_at,
                            item.content_hash,
                            model,
                            generation,
                            vector.length,
                            '[]',
                            quantized.bytes,
                            quantized.norm,
                            timestamp,
                        );
                        vectorBandBuckets(vector).forEach((bucket, band) =>
                            insertBucket.run(chunkId, band, bucket),
                        );
                        persistedChunks += 1;
                    }
                }
                this.db.exec('COMMIT');
            } catch (error) {
                this.db.exec('ROLLBACK');
                throw error;
            }
            return { syncedSources: persistedSources, syncedChunks: persistedChunks };
        });
    }

    getSemanticStats(): SemanticVectorStats {
        const rawModel = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeModel');
        const rawGeneration = readAppSettingJson<unknown>(this.db, 'ai.semantic.activeGeneration');
        const rawIndexedAt = readAppSettingJson<unknown>(this.db, 'ai.semantic.indexedAt');
        const activeModel = typeof rawModel === 'string' && rawModel.trim() ? rawModel : null;
        const activeGeneration =
            typeof rawGeneration === 'string' && rawGeneration.trim() ? rawGeneration : null;
        const indexedAt = typeof rawIndexedAt === 'string' && rawIndexedAt.trim() ? rawIndexedAt : null;

        const eligibleGuaranteedRow = this.db
            .prepare(
                `SELECT count(*) AS total FROM (${UNIFIED_KNOWLEDGE_SOURCES_SQL}) src
                 WHERE src.source_type <> 'note'
                    OR trim(src.title, char(9) || char(10) || char(13) || ' ') <> ''`,
            )
            .get() as { total: number };
        let eligibleSources = Number(eligibleGuaranteedRow.total);
        const untitledNotes = this.db
            .prepare(
                `SELECT content FROM notes
                 WHERE locked = 0 AND deleted_at IS NULL
                   AND trim(title, char(9) || char(10) || char(13) || ' ') = ''
                   AND trim(content, char(9) || char(10) || char(13) || ' ') <> ''`,
            )
            .iterate() as Iterable<{ content: string }>;
        for (const note of untitledNotes) {
            if (stripHtmlToPlainText(String(note.content ?? '').slice(0, 500_000))) {
                eligibleSources += 1;
            }
        }

        const cacheRow = this.db.prepare('SELECT count(*) AS total FROM ai_summary_cache').get() as {
            total: number;
        };
        const cachedSummaries = Number(cacheRow.total);

        if (!activeModel || !activeGeneration) {
            return {
                activeModel: null,
                activeGeneration: null,
                indexedAt,
                sources: 0,
                chunks: 0,
                eligibleSources,
                pendingSources: eligibleSources,
                storageBytes: 0,
                cachedSummaries,
                binaryQuantized: false,
            };
        }

        const chunkRow = this.db
            .prepare(
                `SELECT count(*) AS chunks,
                        count(DISTINCT source_type || ':' || source_id) AS sources,
                        coalesce(sum(coalesce(length(vector_blob), 0) + length(vector_json)), 0) AS bytes,
                        coalesce(sum(CASE WHEN vector_blob IS NOT NULL THEN 1 ELSE 0 END), 0) AS blob_chunks
                 FROM semantic_chunks
                 WHERE model = ? AND generation_id = ?`,
            )
            .get(activeModel, activeGeneration) as {
            chunks: number;
            sources: number;
            bytes: number;
            blob_chunks: number;
        };

        const pendingGuaranteedRow = this.db
            .prepare(
                `SELECT count(*) AS total FROM (${UNIFIED_KNOWLEDGE_SOURCES_SQL}) src
                 WHERE (src.source_type <> 'note' OR trim(src.title, char(9) || char(10) || char(13) || ' ') <> '')
                   AND (
                     NOT EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = src.source_type
                         AND sc.source_id = src.source_id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                     )
                     OR EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = src.source_type
                         AND sc.source_id = src.source_id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                         AND sc.source_updated_at <> src.source_updated_at
                     )
                   )`,
            )
            .get(activeModel, activeGeneration, activeModel, activeGeneration) as { total: number };
        let pendingSources = Number(pendingGuaranteedRow.total);
        const pendingUntitledNotes = this.db
            .prepare(
                `SELECT n.content FROM notes n
                 WHERE n.locked = 0 AND n.deleted_at IS NULL
                   AND trim(n.title, char(9) || char(10) || char(13) || ' ') = ''
                   AND trim(n.content, char(9) || char(10) || char(13) || ' ') <> ''
                   AND (
                     NOT EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = 'note'
                         AND sc.source_id = n.id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                     )
                     OR EXISTS (
                       SELECT 1 FROM semantic_chunks sc
                       WHERE sc.source_type = 'note'
                         AND sc.source_id = n.id
                         AND sc.model = ?
                         AND sc.generation_id = ?
                         AND sc.source_updated_at <> n.updated_at
                     )
                   )`,
            )
            .iterate(activeModel, activeGeneration, activeModel, activeGeneration) as Iterable<{
            content: string;
        }>;
        for (const note of pendingUntitledNotes) {
            if (stripHtmlToPlainText(String(note.content ?? '').slice(0, 500_000))) {
                pendingSources += 1;
            }
        }

        const chunks = Number(chunkRow.chunks);
        return {
            activeModel,
            activeGeneration,
            indexedAt,
            sources: Number(chunkRow.sources),
            chunks,
            eligibleSources,
            pendingSources,
            storageBytes: Number(chunkRow.bytes),
            cachedSummaries,
            binaryQuantized: chunks > 0 && Number(chunkRow.blob_chunks) === chunks,
        };
    }

    clearSemanticIndex(): { deletedChunks: number } {
        this.clearEpoch += 1;
        this.activeAbortController?.abort(new Error('Semantic index was cleared.'));
        let deletedChunks = 0;
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const countRow = this.db.prepare('SELECT count(*) AS total FROM semantic_chunks').get() as {
                total: number;
            };
            deletedChunks = Number(countRow.total);
            // Avoid O(N^2) per-row UNINDEXED FTS5 deletes during full index clear.
            this.db.exec('DROP TRIGGER IF EXISTS semantic_chunk_search_delete');
            try {
                this.db.prepare('DELETE FROM semantic_chunks').run();
                this.db.prepare('DELETE FROM semantic_vector_buckets').run();
                this.db.prepare('DELETE FROM semantic_chunk_search').run();
            } finally {
                this.db.exec(SEMANTIC_CHUNK_SEARCH_TRIGGERS[1]!);
            }
            this.db
                .prepare(
                    `DELETE FROM app_settings WHERE key IN (
                      'ai.semantic.activeModel',
                      'ai.semantic.activeGeneration',
                      'ai.semantic.indexedAt',
                      'ai.semantic.progress'
                    )`,
                )
                .run();
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
        return { deletedChunks };
    }
}
