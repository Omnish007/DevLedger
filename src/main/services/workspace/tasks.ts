import { randomUUID } from 'node:crypto';
import type {
    BulkActionResult,
    BulkTaskAction,
    PageRequest,
    PageResult,
    TaskFromNoteInput,
    TaskFromNoteResult,
    TaskInput,
    TaskRecord,
    TaskRelationSummary,
    TaskStatus,
} from '../../../shared/contracts.js';
import { isValidDateOnly } from '../../../domain/date-only.ts';
import { escapeLikeQuery, normalizePage } from '../../../domain/pagination.ts';
import { safeFtsQuery } from '../../../domain/validation.ts';
import { mapLink } from '../operations-mappers.ts';
import { mapTask, nowIso } from './base.ts';
import { executeBulkTaskAction } from './bulk.ts';
import { WorkspaceNotesService } from './notes.ts';
import { buildTaskRelationSummaries } from './task-relations.ts';
import {
    type TaskTimerContext,
    getActiveTaskTimer,
    heartbeatActiveTaskTimer,
    resolveTaskTimerRecovery,
    startTaskTimer,
    stopTaskTimer,
} from './task-timers.ts';
import { closeActiveTimerForTask, upsertEntityTrashEntry } from './trash-helpers.ts';

export class WorkspaceTasksService extends WorkspaceNotesService {
    private timerContext(): TaskTimerContext {
        return {
            db: this.db,
            sessionId: this.sessionId,
            assertTaskExists: (taskId) => this.assertTaskExists(taskId),
            addActivity: (entityType, entityId, eventType, summary) =>
                this.addActivity(entityType, entityId, eventType, summary),
        };
    }

    listTasksPage(input: PageRequest = {}): PageResult<TaskRecord> {
        const { limit, offset, query } = normalizePage(input);
        const projectId = input.projectId ?? null;
        const status = input.status ?? null;
        const normalizedQuery = query.trim().toLocaleLowerCase();
        const likePattern = `%${escapeLikeQuery(normalizedQuery)}%`;
        const match = safeFtsQuery(query);
        const includeCompleted = input.includeCompleted !== false;
        const includeArchived = input.includeArchived === true ? 1 : 0;
        const order = `COALESCE(due_date, date(due_at, 'localtime')) IS NULL,
      COALESCE(due_date, date(due_at, 'localtime')), due_date IS NULL, due_at, created_at`;
        const queryClause =
            normalizedQuery === ''
                ? ''
                : match
                  ? ` AND (id IN (SELECT task_id FROM task_search WHERE task_search MATCH ?) OR lower(title) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\')`
                  : ` AND (lower(title) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\')`;
        const clauses: string[] = ['deleted_at IS NULL'];
        const params: unknown[] = [];
        if (!includeArchived) clauses.push('archived_at IS NULL');
        if (projectId !== null) {
            clauses.push('project_id = ?');
            params.push(projectId);
        }
        if (status !== null) {
            clauses.push('status = ?');
            params.push(status);
        } else if (!includeCompleted) {
            clauses.push("status NOT IN ('completed', 'cancelled')");
        }
        if (normalizedQuery !== '') {
            if (match) params.push(match, likePattern, likePattern);
            else params.push(likePattern, likePattern);
        }
        const where = `${clauses.join(' AND ')}${queryClause}`;
        const totalRow = this.db
            .prepare(`SELECT count(*) AS total FROM tasks WHERE ${where}`)
            .get(...params) as { total: number };
        const rows = this.db
            .prepare(
                `WITH RECURSIVE selected(id) AS (
        SELECT id FROM tasks WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?
      ), ancestors(id) AS (
        SELECT id FROM selected
        UNION
        SELECT parent.parent_id FROM tasks parent JOIN ancestors child ON parent.id = child.id
          WHERE parent.parent_id IS NOT NULL AND parent.deleted_at IS NULL
      )
      SELECT task.* FROM tasks task JOIN ancestors ON ancestors.id = task.id
      WHERE task.deleted_at IS NULL ORDER BY ${order}`,
            )
            .all(...params, limit, offset) as Array<Record<string, unknown>>;
        const items = rows.map(mapTask);
        return {
            items,
            total: Number(totalRow.total),
            limit,
            offset,
            hasMore: offset + limit < Number(totalRow.total),
        };
    }

    getTaskById(id: string): TaskRecord | null {
        return this.getTask(id) ?? null;
    }

    getTaskTitles(ids: string[]): Record<string, string> {
        const uniqueIds = [...new Set(ids)]
            .filter((id) => typeof id === 'string' && id.length > 0)
            .slice(0, 200);
        if (uniqueIds.length === 0) return {};
        const placeholders = uniqueIds.map(() => '?').join(',');
        const rows = this.db
            .prepare(`SELECT id, title FROM tasks WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
            .all(...uniqueIds) as Array<{ id: string; title: string }>;
        return Object.fromEntries(rows.map((row) => [String(row.id), String(row.title)]));
    }

    getTaskRelationSummaries(ids: string[]): Record<string, TaskRelationSummary> {
        return buildTaskRelationSummaries(this.db, ids);
    }

    private validateTaskDueDate(dueAt: string | null | undefined, dueDate: string | null | undefined): void {
        if (dueAt && dueDate)
            throw new Error('A task cannot have both a date-only deadline and a timed deadline.');
        if (dueDate && !isValidDateOnly(dueDate))
            throw new Error('Due date must be a valid YYYY-MM-DD calendar date.');
        if (dueAt && !Number.isFinite(Date.parse(dueAt)))
            throw new Error('Due date-time must be a valid timestamp.');
    }

    createTask(input: TaskInput): TaskRecord {
        this.assertProjectExists(input.projectId);
        if (input.parentId) this.assertParent(input.parentId, input.projectId);
        this.validateTaskDueDate(input.dueAt, input.dueDate);
        const id = randomUUID();
        const now = nowIso();
        this.db
            .prepare(
                `INSERT INTO tasks (id, project_id, parent_id, title, description, priority, due_at, due_date,
      estimate_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
                id,
                input.projectId,
                input.parentId ?? null,
                input.title.trim(),
                input.description?.trim() ?? '',
                input.priority ?? 'medium',
                input.dueAt ?? null,
                input.dueDate ?? null,
                input.estimateMinutes ?? null,
                now,
                now,
            );
        this.addActivity('task', id, 'created', `Created task ${input.title.trim()}`);
        const task = this.getTask(id);
        if (!task) throw new Error('Task creation could not be verified.');
        return task;
    }

    updateTask(id: string, input: Partial<TaskInput> & { status?: TaskStatus | undefined }): TaskRecord {
        const existing = this.db
            .prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL')
            .get(id) as Record<string, unknown> | undefined;
        if (!existing) throw new Error('Task not found.');
        const existingProjectId = existing['project_id'] ? String(existing['project_id']) : null;
        const projectId = input.projectId === undefined ? existingProjectId : input.projectId;
        const parentId =
            input.parentId === undefined
                ? existing['parent_id']
                    ? String(existing['parent_id'])
                    : null
                : input.parentId;
        if (projectId) this.assertProjectExists(projectId);
        if (projectId !== existingProjectId) {
            const hasSubtasks = this.db
                .prepare('SELECT 1 FROM tasks WHERE parent_id = ? AND deleted_at IS NULL LIMIT 1')
                .get(id);
            if (hasSubtasks) {
                throw new Error('Cannot move a task to another project while it has active subtasks.');
            }
            const hasDependencies = this.db
                .prepare(
                    'SELECT 1 FROM task_dependencies WHERE task_id = ? OR depends_on_task_id = ? LIMIT 1',
                )
                .get(id, id);
            if (hasDependencies) {
                throw new Error('Cannot move a task to another project while it has task dependencies.');
            }
        }
        if (parentId) this.assertParent(parentId, projectId, id);
        if (parentId) {
            const cycle = this.db
                .prepare(
                    `WITH RECURSIVE ancestor_chain(id, parent_id) AS (
          SELECT id, parent_id FROM tasks WHERE id = ? AND deleted_at IS NULL
          UNION
          SELECT parent.id, parent.parent_id FROM tasks parent
            JOIN ancestor_chain child ON parent.id = child.parent_id
            WHERE parent.deleted_at IS NULL
        )
        SELECT 1 AS creates_cycle FROM ancestor_chain WHERE id = ? LIMIT 1`,
                )
                .get(parentId, id) as { creates_cycle: number } | undefined;
            if (cycle) throw new Error('A task cannot become its own ancestor.');
        }

        const dueWasChanged = input.dueAt !== undefined || input.dueDate !== undefined;
        const nextDueAt = dueWasChanged
            ? (input.dueAt ?? null)
            : existing['due_at']
              ? String(existing['due_at'])
              : null;
        const nextDueDate = dueWasChanged
            ? (input.dueDate ?? null)
            : existing['due_date']
              ? String(existing['due_date'])
              : null;
        this.validateTaskDueDate(nextDueAt, nextDueDate);
        const next = {
            title: input.title?.trim() ?? String(existing['title']),
            description: input.description?.trim() ?? String(existing['description']),
            status: input.status ?? existing['status'],
            priority: input.priority ?? existing['priority'],
            dueAt: nextDueAt,
            dueDate: nextDueDate,
            estimateMinutes:
                input.estimateMinutes === undefined ? existing['estimate_minutes'] : input.estimateMinutes,
        };
        this.db
            .prepare(
                `UPDATE tasks SET project_id = ?, parent_id = ?, title = ?, description = ?, status = ?,
      priority = ?, due_at = ?, due_date = ?, estimate_minutes = ?, updated_at = ? WHERE id = ?`,
            )
            .run(
                projectId,
                parentId,
                next.title,
                next.description,
                next.status,
                next.priority,
                next.dueAt,
                next.dueDate,
                next.estimateMinutes ?? null,
                nowIso(),
                id,
            );
        this.addActivity('task', id, 'updated', `Updated task ${next.title}`);
        const task = this.getTask(id);
        if (!task) throw new Error('Task update could not be verified.');
        return task;
    }

    removeTask(id: string): void {
        const now = nowIso();
        const remove = () => {
            const existing = this.db
                .prepare('SELECT id, project_id, title FROM tasks WHERE id = ? AND deleted_at IS NULL')
                .get(id) as { id: string; project_id: string | null; title: string } | undefined;
            if (!existing) throw new Error('Task not found.');
            closeActiveTimerForTask(this.db, id, now);
            const result = this.db
                .prepare(
                    'UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                )
                .run(now, now, id);
            if (result.changes === 0) throw new Error('Task not found.');
            upsertEntityTrashEntry(this.db, {
                entityType: 'task',
                entityId: id,
                title: existing.title,
                projectId: existing.project_id,
                deletedAt: now,
            });
            this.addActivity('task', id, 'deleted', 'Moved task to trash');
        };
        if (typeof this.db.transaction === 'function') {
            this.db.transaction(remove).immediate();
            return;
        }
        this.db.exec('BEGIN IMMEDIATE');
        try {
            remove();
            this.db.exec('COMMIT');
        } catch (error) {
            this.db.exec('ROLLBACK');
            throw error;
        }
    }

    createTaskFromNote(input: TaskFromNoteInput): TaskFromNoteResult {
        const note = this.db
            .prepare('SELECT id, project_id, title, locked FROM notes WHERE id = ? AND deleted_at IS NULL')
            .get(input.noteId) as
            { id: string; project_id: string | null; title: string; locked: number } | undefined;
        if (!note) throw new Error('Source note not found.');
        if (note.locked) throw new Error('Unlock the note before converting items to tasks.');

        const projectId = input.projectId ?? note.project_id;
        if (!projectId) throw new Error('Select a project before creating a task from this note.');
        this.assertProjectExists(projectId);

        const title = input.title.trim();
        if (!title || title.length > 200) throw new Error('Task title must be between 1 and 200 characters.');
        this.validateTaskDueDate(null, input.dueDate);

        const sourceBlockId = input.sourceBlockId?.trim() || undefined;
        if (sourceBlockId && !input.allowDuplicate) {
            const existingLink = this.db
                .prepare(
                    `SELECT el.* FROM entity_links el
                     JOIN tasks t ON t.id = el.target_id
                     WHERE el.source_type = 'note' AND el.source_id = ?
                       AND el.target_type = 'task' AND el.relationship = 'action-item'
                       AND t.deleted_at IS NULL
                       AND json_extract(el.metadata_json, '$.blockId') = ?
                     LIMIT 1`,
                )
                .get(note.id, sourceBlockId) as Record<string, unknown> | undefined;
            if (existingLink) {
                const existingTask = this.getTask(String(existingLink['target_id']));
                if (existingTask) {
                    return {
                        task: existingTask,
                        link: mapLink(existingLink, 'outgoing'),
                        duplicateOfTaskId: existingTask.id,
                    };
                }
            }
        }

        const taskId = randomUUID();
        const linkId = randomUUID();
        const now = nowIso();
        const noteLabel = note.title || 'Untitled note';
        const snippet = input.sourceSnippet?.trim();
        const fallbackDescription = snippet
            ? `From note "${noteLabel}": ${snippet.slice(0, 280)}`
            : `From note "${noteLabel}"`;
        const description = input.description?.trim() || fallbackDescription;
        const metadata: Record<string, unknown> = {
            ...(sourceBlockId ? { blockId: sourceBlockId } : {}),
            ...(snippet ? { snippet: snippet.slice(0, 280) } : {}),
            noteTitle: noteLabel,
        };

        const tx = this.db.transaction(() => {
            this.db
                .prepare(
                    `INSERT INTO tasks (id, project_id, parent_id, title, description, priority, due_at, due_date,
                     estimate_minutes, created_at, updated_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, ?)`,
                )
                .run(
                    taskId,
                    projectId,
                    title,
                    description,
                    input.priority ?? 'medium',
                    null,
                    input.dueDate ?? null,
                    now,
                    now,
                );
            this.db
                .prepare(
                    `INSERT INTO entity_links
                     (id, source_type, source_id, target_type, target_id, relationship, created_at, metadata_json)
                     VALUES (?, 'note', ?, 'task', ?, 'action-item', ?, ?)`,
                )
                .run(linkId, note.id, taskId, now, JSON.stringify(metadata));
            this.addActivity('task', taskId, 'created', `Created task ${title} from note`);
        });
        tx.immediate();

        const task = this.getTask(taskId);
        const linkRow = this.db.prepare('SELECT * FROM entity_links WHERE id = ?').get(linkId) as
            Record<string, unknown> | undefined;
        if (!task || !linkRow) throw new Error('Task creation from note could not be verified.');
        return { task, link: mapLink(linkRow, 'outgoing') };
    }

    bulkTasks(ids: string[], action: BulkTaskAction): BulkActionResult {
        return executeBulkTaskAction(this.db, ids, action, (entityType, entityId, eventType, summary) =>
            this.addActivity(entityType, entityId, eventType, summary),
        );
    }

    startTimer(taskId: string): string {
        return startTaskTimer(this.timerContext(), taskId);
    }
    stopTimer(taskId: string): number {
        return stopTaskTimer(this.timerContext(), taskId);
    }
    getActiveTimer() {
        return getActiveTaskTimer(this.timerContext());
    }
    heartbeatActiveTimer(at = nowIso()): void {
        heartbeatActiveTaskTimer(this.timerContext(), at);
    }
    resolveTimerRecovery(taskId: string, action: 'resume' | 'stop' | 'discard', endedAt?: string): void {
        resolveTaskTimerRecovery(this.timerContext(), taskId, action, endedAt);
    }
}
