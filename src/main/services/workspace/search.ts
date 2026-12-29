import type { SearchInput, SearchResult, SearchV2Response } from '../../../shared/contracts.js';
import { escapeLikeQuery } from '../../../domain/pagination.ts';
import { parseSearchQuery } from '../../../domain/search-query.ts';
import { fuseByRrf, localDayBoundsUtc, type RankedIdItem } from '../../../domain/search-text.ts';
import { buildLexicalQueryPlan } from '../../../domain/validation.ts';
import { WorkspaceDashboardService } from './dashboard.ts';
import {
    countHiddenNotes,
    hydrateNoteSearchResults,
    type SearchEntityContext,
    searchContactsRanked,
    searchDocumentsRanked,
    searchNotesRanked,
    searchProjectsRanked,
    searchTasksRanked,
} from './search-entities.ts';

export interface SearchV2Options {
    cloudMcpOnly?: boolean | undefined;
    allowedProjectIds?: string[] | null | undefined;
    offset?: number | undefined;
}

export class WorkspaceSearchService extends WorkspaceDashboardService {
    private runSafeFts<T>(queryFn: () => T[]): T[] {
        try {
            return queryFn();
        } catch {
            return [];
        }
    }

    private resolveProjectFilter(nameOrHint: string, explicitProjectId: string | null): string | null {
        const needle = nameOrHint.trim();
        const exact = this.db
            .prepare(
                `SELECT id, name FROM projects WHERE deleted_at IS NULL
                 AND (name = ? COLLATE NOCASE OR slug = ? COLLATE NOCASE) LIMIT 2`,
            )
            .all(needle, needle) as Array<{ id: string; name: string }>;
        const candidates = exact.length
            ? exact
            : (this.db
                  .prepare(
                      `SELECT id, name FROM projects WHERE deleted_at IS NULL
                       AND (name LIKE ? ESCAPE '\\' OR aliases_json LIKE ? ESCAPE '\\')
                       ORDER BY name LIMIT 3`,
                  )
                  .all(`%${escapeLikeQuery(needle)}%`, `%${escapeLikeQuery(needle)}%`) as Array<{
                  id: string;
                  name: string;
              }>);
        if (candidates.length > 1) {
            throw new Error(`Project filter “${needle}” is ambiguous. Use its full name.`);
        }
        if (!candidates.length) return null;
        if (explicitProjectId && explicitProjectId !== candidates[0]!.id) return null;
        return candidates[0]!.id;
    }

    private resolveFolderFilter(folderPath: string, projectId: string | null): string | null {
        const leaf = folderPath
            .split('/')
            .map((s) => s.trim())
            .filter(Boolean)
            .at(-1);
        if (!leaf) return null;
        const row = this.db
            .prepare(
                `SELECT id FROM note_folders WHERE deleted_at IS NULL
                 AND (? IS NULL OR project_id = ?) AND lower(name) = lower(?) LIMIT 1`,
            )
            .get(projectId, projectId, leaf) as { id: string } | undefined;
        return row?.id ?? null;
    }

    search(input: SearchInput): SearchResult[] {
        return this.searchScored(input).map((entry) => entry.result);
    }

    searchV2(input: SearchInput, options: SearchV2Options = {}): SearchV2Response<SearchResult> {
        const limit = Math.min(Math.max(input.limit ?? 15, 1), 50);
        const offset = Math.max(options.offset ?? 0, 0);
        const queryVariants = [
            input.query,
            ...(input.queries ?? []).filter((q) => q.trim() && q.trim() !== input.query.trim()),
        ].slice(0, 4);

        const allLists: Array<Array<RankedIdItem<SearchResult>>> = [];
        const allWeights: number[] = [];
        const tagExistsCache = new Map<string, boolean>();
        const projectFilterCache = new Map<string, string | null>();
        const folderFilterCache = new Map<string, string | null>();
        let resolvedProjectId: string | null = input.projectId ?? null;
        let queryText = '';

        for (let i = 0; i < queryVariants.length; i += 1) {
            const variant = queryVariants[i]!;
            const filters = parseSearchQuery(variant);
            const plan = buildLexicalQueryPlan(filters.text);
            const types = new Set(input.types ?? ['project', 'note', 'task', 'document', 'contact']);
            if (filters.entityType) {
                if (types.has(filters.entityType)) {
                    for (const t of [...types]) if (t !== filters.entityType) types.delete(t);
                } else continue;
            }
            if (filters.status) {
                if (types.has('task')) {
                    for (const t of [...types]) if (t !== 'task') types.delete(t);
                } else continue;
            }
            let projectParam = input.projectId ?? null;
            if (filters.project) {
                const projKey = `${projectParam ?? ''}\0${filters.project}`;
                if (projectFilterCache.has(projKey)) {
                    projectParam = projectFilterCache.get(projKey) ?? null;
                } else {
                    projectParam = this.resolveProjectFilter(filters.project, projectParam);
                    projectFilterCache.set(projKey, projectParam);
                }
                if (!projectParam) continue;
                resolvedProjectId = projectParam;
            }
            if (
                !plan.strictFts &&
                !filters.tag &&
                !filters.project &&
                !filters.folder &&
                !filters.entityType &&
                !filters.extension &&
                !filters.status &&
                !filters.after &&
                !filters.before
            ) {
                continue;
            }
            const tagName = filters.tag ?? null;
            if (tagName) {
                const tagKey = tagName.toLowerCase();
                let exists = tagExistsCache.get(tagKey);
                if (exists === undefined) {
                    exists = Boolean(
                        this.db.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE').get(tagName),
                    );
                    tagExistsCache.set(tagKey, exists);
                }
                if (!exists) continue;
            }
            let folderIdFilter: string | null = null;
            if (filters.folder) {
                const folderKey = `${projectParam ?? ''}\0${filters.folder}`;
                if (folderFilterCache.has(folderKey)) {
                    folderIdFilter = folderFilterCache.get(folderKey) ?? null;
                } else {
                    folderIdFilter = this.resolveFolderFilter(filters.folder, projectParam);
                    folderFilterCache.set(folderKey, folderIdFilter);
                }
                if (!folderIdFilter) continue;
            }

            if (i === 0) queryText = filters.text.trim().toLowerCase();
            // Timezone-safe local calendar date boundaries (fixes UTC vs localtime mismatch).
            const after = filters.after ? localDayBoundsUtc(filters.after, input.timeZone).startIso : null;
            const before = filters.before ? localDayBoundsUtc(filters.before, input.timeZone).endIso : null;
            const context: SearchEntityContext = {
                db: this.db,
                filters,
                plan,
                projectParam,
                folderIdFilter,
                tagName,
                after,
                before,
                includeArchived: Boolean(input.includeArchived || filters.includeArchived),
                hasText: Boolean(plan.strictFts),
                escapedRaw: `%${escapeLikeQuery(filters.text.trim().toLowerCase())}%`,
                limit: Math.min(50, limit + offset + 10),
                cloudMcpOnly: options.cloudMcpOnly,
                allowedProjectIds: options.allowedProjectIds,
                runSafeFts: (fn) => this.runSafeFts(fn),
            };
            const variantFactor = i === 0 ? 1 : 0.8;
            const push = (res: { lists: Array<Array<RankedIdItem<SearchResult>>>; weights: number[] }) => {
                allLists.push(...res.lists);
                allWeights.push(...res.weights.map((w) => w * variantFactor));
            };
            if (types.has('note')) push(searchNotesRanked(context));
            if (types.has('task')) push(searchTasksRanked(context));
            if (types.has('document')) push(searchDocumentsRanked(context));
            if (types.has('contact')) push(searchContactsRanked(context));
            if (types.has('project')) push(searchProjectsRanked(context));
        }

        const fused = fuseByRrf(allLists, {
            k: 60,
            weights: allWeights,
            bonus: (item) => {
                let b = 0;
                if (queryText && item.title.toLowerCase() === queryText) b += 0.025;
                if (item.lifecycleStatus === 'superseded' || item.lifecycleStatus === 'deprecated')
                    b -= 0.004;
                if (item.lifecycleStatus === 'accepted') b += 0.002;
                return b;
            },
        });
        const totalMatched = fused.length;
        const page = hydrateNoteSearchResults(
            this.db,
            fused.slice(offset, offset + limit).map((e) => e.item),
        );
        const hidden = countHiddenNotes(this.db, resolvedProjectId);
        const hasMore = offset + page.length < totalMatched;
        return {
            items: page,
            totalMatched,
            hidden,
            nextCursor: hasMore ? String(offset + limit) : null,
            suggestNarrowBy:
                totalMatched > limit ? ['project', 'folder', 'tag', 'after/before', 'type'] : undefined,
        };
    }

    searchScored(input: SearchInput): Array<{ result: SearchResult; score: number }> {
        const res = this.searchV2(input);
        // Preserve monotonic descending relevance score for hybrid fusion callers.
        return res.items.map((result, idx) => ({ result, score: 1000 - idx * 10 }));
    }
}
