import { randomUUID } from 'node:crypto';
import type {
    PageRequest,
    PageResult,
    ProjectDeleteMode,
    ProjectDeleteResult,
    ProjectInput,
    ProjectRecord,
    ProjectStatus,
} from '../../../shared/contracts.js';
import { normalizePage, escapeLikeQuery } from '../../../domain/pagination.ts';
import { WorkspaceContactsService } from './contacts.ts';
import { closeActiveTimerForTask, upsertEntityTrashEntry } from './trash-helpers.ts';

import { nowIso, mapProject } from './base.ts';

export class WorkspaceProjectsService extends WorkspaceContactsService {
    listProjectsPage(input: PageRequest = {}): PageResult<ProjectRecord> {
        const { limit, offset, query } = normalizePage(input);
        const includeArchived = input.includeArchived === true;
        const pattern = `%${escapeLikeQuery(query)}%`;
        const where = `p.deleted_at IS NULL AND (? = 1 OR p.status != 'archived')
      AND (? = '' OR p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')`;
        const params = [includeArchived ? 1 : 0, query, pattern, pattern] as const;
        const totalRow = this.db
            .prepare(`SELECT count(*) AS total FROM projects p WHERE ${where}`)
            .get(...params) as { total: number };
        const rows = this.db
            .prepare(
                `SELECT p.*,
        (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL) AS task_count,
        (SELECT count(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.status NOT IN ('completed', 'cancelled')) AS open_task_count,
        (SELECT count(*) FROM notes n WHERE n.project_id = p.id AND n.deleted_at IS NULL) AS note_count
      FROM projects p WHERE ${where} ORDER BY
        CASE p.status WHEN 'active' THEN 0 WHEN 'on_hold' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
        p.updated_at DESC LIMIT ? OFFSET ?`,
            )
            .all(...params, limit, offset) as Array<Record<string, unknown>>;
        const items = rows.map(mapProject);
        return {
            items,
            total: Number(totalRow.total),
            limit,
            offset,
            hasMore: offset + items.length < Number(totalRow.total),
        };
    }

    getProjectById(id: string): ProjectRecord | null {
        return this.getProject(id) ?? null;
    }

    getProjectNames(ids: string[]): Record<string, string> {
        const uniqueIds = [...new Set(ids)].slice(0, 200);
        if (!uniqueIds.length) return {};
        const placeholders = uniqueIds.map(() => '?').join(', ');
        const rows = this.db
            .prepare(`SELECT id, name FROM projects WHERE deleted_at IS NULL AND id IN (${placeholders})`)
            .all(...uniqueIds) as Array<{ id: string; name: string }>;
        return Object.fromEntries(rows.map((row) => [row.id, row.name]));
    }

    createProject(input: ProjectInput): ProjectRecord {
        const id = randomUUID();
        const now = nowIso();
        const slug =
            input.slug?.trim() ||
            input.name
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 60) ||
            null;
        const aliasesJson = JSON.stringify(
            (input.aliases ?? [])
                .map((a) => a.trim())
                .filter(Boolean)
                .slice(0, 20),
        );
        const cloudMcpAllowed = input.cloudMcpAllowed === false ? 0 : 1;
        const insert = this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO projects (id, name, description, type, slug, aliases_json, cloud_mcp_allowed, repo_path, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                )
                .run(
                    id,
                    input.name.trim(),
                    input.description?.trim() ?? '',
                    input.type,
                    slug,
                    aliasesJson,
                    cloudMcpAllowed,
                    input.repoPath?.trim() || null,
                    now,
                    now,
                );
            this.addActivity('project', id, 'created', `Created project ${input.name.trim()}`);
        });
        insert.immediate();
        const project = this.getProject(id);
        if (!project) throw new Error('Project creation could not be verified.');
        return project;
    }

    updateProject(
        id: string,
        input: { [K in keyof ProjectInput]?: ProjectInput[K] | undefined } & {
            status?: ProjectStatus | undefined;
        },
    ): ProjectRecord {
        const existing = this.db
            .prepare('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL')
            .get(id) as Record<string, unknown> | undefined;
        if (!existing) throw new Error('Project not found.');
        const next = {
            name: input.name?.trim() ?? String(existing['name']),
            description: input.description?.trim() ?? String(existing['description']),
            type: input.type ?? existing['type'],
            status: input.status ?? existing['status'],
            slug: input.slug === undefined ? (existing['slug'] ?? null) : input.slug?.trim() || null,
            aliasesJson:
                input.aliases === undefined
                    ? String(existing['aliases_json'] ?? '[]')
                    : JSON.stringify(
                          input.aliases
                              .map((a) => a.trim())
                              .filter(Boolean)
                              .slice(0, 20),
                      ),
            cloudMcpAllowed:
                input.cloudMcpAllowed === undefined
                    ? Number(existing['cloud_mcp_allowed'] ?? 1)
                    : input.cloudMcpAllowed
                      ? 1
                      : 0,
            repoPath:
                input.repoPath === undefined
                    ? (existing['repo_path'] ?? null)
                    : input.repoPath?.trim() || null,
        };
        this.db
            .prepare(
                `UPDATE projects SET name = ?, description = ?, type = ?, status = ?, slug = ?, aliases_json = ?, cloud_mcp_allowed = ?, repo_path = ?, updated_at = ? WHERE id = ?`,
            )
            .run(
                next.name,
                next.description,
                next.type,
                next.status,
                next.slug,
                next.aliasesJson,
                next.cloudMcpAllowed,
                next.repoPath,
                nowIso(),
                id,
            );
        this.addActivity('project', id, 'updated', `Updated project ${next.name}`);
        const project = this.getProject(id);
        if (!project) throw new Error('Project update could not be verified.');
        return project;
    }

    archiveProject(id: string): void {
        const result = this.db
            .prepare(
                `UPDATE projects SET status = 'archived', updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
            )
            .run(nowIso(), id);
        if (result.changes === 0) throw new Error('Project not found.');
        this.addActivity('project', id, 'archived', 'Archived project');
    }

    restoreProject(id: string): ProjectRecord {
        const result = this.db
            .prepare(
                `UPDATE projects SET status = 'active', updated_at = ? WHERE id = ? AND deleted_at IS NULL AND status = 'archived'`,
            )
            .run(nowIso(), id);
        if (result.changes !== 1) throw new Error('Archived project not found.');
        this.addActivity('project', id, 'restored', 'Restored project');
        const project = this.getProject(id);
        if (!project) throw new Error('Project restore could not be verified.');
        return project;
    }

    removeProject(id: string, mode: ProjectDeleteMode = 'cascade'): ProjectDeleteResult {
        const now = nowIso();
        let result: ProjectDeleteResult = {
            mode,
            deletedTasks: 0,
            deletedNotes: 0,
            deletedDocuments: 0,
            deletedFolders: 0,
            detachedTasks: 0,
            detachedNotes: 0,
            detachedDocuments: 0,
            detachedFolders: 0,
            detachedLockedNotes: 0,
        };
        const tx = this.db.transaction(() => {
            const project = this.db
                .prepare('SELECT id, name FROM projects WHERE id = ? AND deleted_at IS NULL')
                .get(id) as { id: string; name: string } | undefined;
            if (!project) throw new Error('Project not found.');

            if (mode === 'detach') {
                const detachedTasks = Number(
                    this.db
                        .prepare(
                            'UPDATE tasks SET project_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                        )
                        .run(now, id).changes,
                );
                const detachedNotes = Number(
                    this.db
                        .prepare(
                            'UPDATE notes SET project_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                        )
                        .run(now, id).changes,
                );
                const detachedDocuments = Number(
                    this.db
                        .prepare(
                            'UPDATE documents SET project_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                        )
                        .run(now, id).changes,
                );
                const rootFolders = this.db
                    .prepare(
                        'SELECT id, name FROM note_folders WHERE project_id = ? AND parent_id IS NULL AND deleted_at IS NULL',
                    )
                    .all(id) as Array<{ id: string; name: string }>;
                const existingInboxNames = new Set(
                    (
                        this.db
                            .prepare(
                                'SELECT lower(name) AS lname FROM note_folders WHERE project_id IS NULL AND parent_id IS NULL AND deleted_at IS NULL',
                            )
                            .all() as Array<{ lname: string }>
                    ).map((r) => r.lname),
                );
                const suffix = ` (${project.name.trim().slice(0, 28)})`;
                for (const folder of rootFolders) {
                    let nextName = folder.name;
                    if (existingInboxNames.has(nextName.toLocaleLowerCase())) {
                        const candidate = `${folder.name.slice(0, Math.max(1, 120 - suffix.length))}${suffix}`;
                        nextName = existingInboxNames.has(candidate.toLocaleLowerCase())
                            ? `${folder.name.slice(0, 108)} (${folder.id.slice(0, 8)})`
                            : candidate;
                    }
                    existingInboxNames.add(nextName.toLocaleLowerCase());
                    this.db
                        .prepare(
                            'UPDATE note_folders SET project_id = NULL, name = ?, updated_at = ? WHERE id = ?',
                        )
                        .run(nextName, now, folder.id);
                }
                const childFolderChanges = Number(
                    this.db
                        .prepare(
                            'UPDATE note_folders SET project_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                        )
                        .run(now, id).changes,
                );
                const detachedFolders = rootFolders.length + childFolderChanges;
                this.db
                    .prepare(
                        'UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                    )
                    .run(now, now, id);
                upsertEntityTrashEntry(this.db, {
                    entityType: 'project',
                    entityId: id,
                    title: project.name,
                    projectId: id,
                    deletedAt: now,
                    metadata: { mode: 'detach' },
                });
                this.addActivity(
                    'project',
                    id,
                    'deleted',
                    `Moved project ${project.name} to trash (items kept without project)`,
                );
                result = {
                    ...result,
                    detachedTasks,
                    detachedNotes,
                    detachedDocuments,
                    detachedFolders,
                };
                return;
            }

            const activeTasks = this.db
                .prepare('SELECT id, title FROM tasks WHERE project_id = ? AND deleted_at IS NULL')
                .all(id) as Array<{ id: string; title: string }>;
            for (const task of activeTasks) {
                closeActiveTimerForTask(this.db, task.id, now);
                this.db
                    .prepare(
                        'UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                    )
                    .run(now, now, task.id);
                upsertEntityTrashEntry(this.db, {
                    entityType: 'task',
                    entityId: task.id,
                    title: task.title,
                    projectId: id,
                    deletedAt: now,
                });
            }

            const unlockedNotes = this.db
                .prepare(
                    'SELECT id, title FROM notes WHERE project_id = ? AND deleted_at IS NULL AND locked = 0',
                )
                .all(id) as Array<{ id: string; title: string }>;
            for (const note of unlockedNotes) {
                this.db
                    .prepare(
                        'UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                    )
                    .run(now, now, note.id);
                upsertEntityTrashEntry(this.db, {
                    entityType: 'note',
                    entityId: note.id,
                    title: note.title || 'Untitled note',
                    projectId: id,
                    deletedAt: now,
                });
            }
            const detachedLockedNotes = Number(
                this.db
                    .prepare(
                        'UPDATE notes SET project_id = NULL, folder_id = NULL, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL AND locked = 1',
                    )
                    .run(now, id).changes,
            );

            const activeDocuments = this.db
                .prepare('SELECT id, title FROM documents WHERE project_id = ? AND deleted_at IS NULL')
                .all(id) as Array<{ id: string; title: string }>;
            for (const doc of activeDocuments) {
                this.db
                    .prepare(
                        'UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                    )
                    .run(now, now, doc.id);
                upsertEntityTrashEntry(this.db, {
                    entityType: 'document',
                    entityId: doc.id,
                    title: doc.title,
                    projectId: id,
                    deletedAt: now,
                });
            }

            const activeFolders = this.db
                .prepare('SELECT id FROM note_folders WHERE project_id = ? AND deleted_at IS NULL')
                .all(id) as Array<{ id: string }>;
            if (activeFolders.length > 0) {
                this.db
                    .prepare(
                        'UPDATE note_folders SET deleted_at = ?, updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
                    )
                    .run(now, now, id);
            }

            this.db
                .prepare(
                    'UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                )
                .run(now, now, id);
            upsertEntityTrashEntry(this.db, {
                entityType: 'project',
                entityId: id,
                title: project.name,
                projectId: id,
                deletedAt: now,
                metadata: {
                    mode: 'cascade',
                    cascadeTaskIds: activeTasks.map((task) => task.id),
                    cascadeNoteIds: unlockedNotes.map((note) => note.id),
                    cascadeDocumentIds: activeDocuments.map((doc) => doc.id),
                    cascadeFolderIds: activeFolders.map((folder) => folder.id),
                },
            });
            this.addActivity(
                'project',
                id,
                'deleted',
                `Moved project ${project.name} and its items to trash`,
            );
            result = {
                ...result,
                deletedTasks: activeTasks.length,
                deletedNotes: unlockedNotes.length,
                deletedDocuments: activeDocuments.length,
                deletedFolders: activeFolders.length,
                detachedLockedNotes,
            };
        });
        tx.immediate();
        return result;
    }
}
