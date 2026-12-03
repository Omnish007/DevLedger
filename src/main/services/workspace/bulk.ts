import type Database from 'better-sqlite3';
import type {
    BulkActionResult,
    BulkDocumentAction,
    BulkFailureItem,
    BulkNoteAction,
    BulkTaskAction,
    EntityType,
} from '../../../shared/contracts.js';
import { assignTag, unassignTag } from '../operations-tags.ts';
import { closeActiveTimerForTask, upsertEntityTrashEntry } from './trash-helpers.ts';

function normalizeUniqueIds(ids: readonly string[]): string[] {
    return [...new Set(ids.filter((id) => typeof id === 'string' && id.trim().length > 0))].slice(0, 200);
}

function assertProjectActive(db: Database.Database, projectId: string): void {
    const row = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
    if (!row) throw new Error('Target project not found.');
}

function assertTagExists(db: Database.Database, tagId: string): void {
    const row = db.prepare('SELECT id FROM tags WHERE id = ?').get(tagId);
    if (!row) throw new Error('Target tag not found.');
}

function applyTagChange(
    db: Database.Database,
    entityType: EntityType,
    entityId: string,
    tagId: string,
    mode: 'add' | 'remove',
): void {
    if (mode === 'add') {
        assignTag(db, entityType, entityId, tagId);
    } else {
        unassignTag(db, entityType, entityId, tagId);
    }
}

function formatSummary(verb: string, succeeded: number, failed: number): string {
    if (failed === 0) return `${verb} ${succeeded} item${succeeded === 1 ? '' : 's'}.`;
    return `${verb} ${succeeded} item${succeeded === 1 ? '' : 's'}; ${failed} failed.`;
}

/**
 * Applies validated bulk mutations across selected Tasks with atomic per-item checks
 * and detailed partial-success reporting.
 */
export function executeBulkTaskAction(
    db: Database.Database,
    rawIds: readonly string[],
    action: BulkTaskAction,
    addActivity: (entityType: string, entityId: string, eventType: string, summary: string) => void,
): BulkActionResult {
    const ids = normalizeUniqueIds(rawIds);
    if (ids.length === 0) {
        return { requested: 0, succeededIds: [], failed: [], summary: 'No tasks selected.' };
    }
    const now = new Date().toISOString();
    const succeededIds: string[] = [];
    const failed: BulkFailureItem[] = [];

    const tx = db.transaction(() => {
        if (action.type === 'move_project') assertProjectActive(db, action.projectId);
        if (action.type === 'add_tag' || action.type === 'remove_tag') assertTagExists(db, action.tagId);

        for (const id of ids) {
            const row = db
                .prepare(
                    'SELECT id, project_id, parent_id, title FROM tasks WHERE id = ? AND deleted_at IS NULL',
                )
                .get(id) as
                { id: string; project_id: string; parent_id: string | null; title: string } | undefined;
            if (!row) {
                failed.push({ id, reason: 'Task not found or already deleted.' });
                continue;
            }
            if (action.type === 'status') {
                db.prepare('UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?').run(
                    action.status,
                    now,
                    id,
                );
                addActivity('task', id, 'updated', `Updated task ${row.title} status`);
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'move_project') {
                if (row.project_id !== action.projectId) {
                    const hasSubtasks = db
                        .prepare('SELECT 1 FROM tasks WHERE parent_id = ? AND deleted_at IS NULL LIMIT 1')
                        .get(id);
                    if (hasSubtasks) {
                        failed.push({
                            id,
                            title: row.title,
                            reason: 'Has active subtasks; move subtasks or detach parent first.',
                        });
                        continue;
                    }
                    if (row.parent_id) {
                        failed.push({
                            id,
                            title: row.title,
                            reason: 'Subtasks must belong to the same project as their parent task.',
                        });
                        continue;
                    }
                    const hasDeps = db
                        .prepare(
                            'SELECT 1 FROM task_dependencies WHERE task_id = ? OR depends_on_task_id = ? LIMIT 1',
                        )
                        .get(id, id);
                    if (hasDeps) {
                        failed.push({
                            id,
                            title: row.title,
                            reason: 'Has task dependencies; clear dependencies before moving projects.',
                        });
                        continue;
                    }
                    db.prepare('UPDATE tasks SET project_id = ?, updated_at = ? WHERE id = ?').run(
                        action.projectId,
                        now,
                        id,
                    );
                    addActivity('task', id, 'updated', `Moved task ${row.title} to another project`);
                }
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'add_tag' || action.type === 'remove_tag') {
                applyTagChange(db, 'task', id, action.tagId, action.type === 'add_tag' ? 'add' : 'remove');
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'archive') {
                db.prepare('UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ?').run(
                    action.archived ? now : null,
                    now,
                    id,
                );
                addActivity(
                    'task',
                    id,
                    action.archived ? 'archived' : 'unarchived',
                    `${action.archived ? 'Archived' : 'Unarchived'} task ${row.title}`,
                );
                succeededIds.push(id);
                continue;
            }
            closeActiveTimerForTask(db, id, now);
            db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
            upsertEntityTrashEntry(db, {
                entityType: 'task',
                entityId: id,
                title: row.title,
                projectId: row.project_id,
                deletedAt: now,
            });
            addActivity('task', id, 'deleted', 'Moved task to trash');
            succeededIds.push(id);
        }
    });
    tx.immediate();

    return {
        requested: ids.length,
        succeededIds,
        failed,
        summary: formatSummary('Updated', succeededIds.length, failed.length),
    };
}

/**
 * Applies validated bulk mutations across selected Notes while enforcing Vault lock protections.
 */
export function executeBulkNoteAction(
    db: Database.Database,
    rawIds: readonly string[],
    action: BulkNoteAction,
    addActivity: (entityType: string, entityId: string, eventType: string, summary: string) => void,
): BulkActionResult {
    const ids = normalizeUniqueIds(rawIds);
    if (ids.length === 0) {
        return { requested: 0, succeededIds: [], failed: [], summary: 'No notes selected.' };
    }
    const now = new Date().toISOString();
    const succeededIds: string[] = [];
    const failed: BulkFailureItem[] = [];

    const tx = db.transaction(() => {
        if (action.type === 'move_project' && action.projectId) assertProjectActive(db, action.projectId);
        if (action.type === 'add_tag' || action.type === 'remove_tag') assertTagExists(db, action.tagId);

        for (const id of ids) {
            const row = db
                .prepare(
                    'SELECT id, project_id, title, locked FROM notes WHERE id = ? AND deleted_at IS NULL',
                )
                .get(id) as
                { id: string; project_id: string | null; title: string; locked: number } | undefined;
            if (!row) {
                failed.push({ id, reason: 'Note not found or already deleted.' });
                continue;
            }
            if (row.locked) {
                failed.push({
                    id,
                    title: 'Locked note',
                    reason: 'Protected notes must be unlocked before bulk changes.',
                });
                continue;
            }
            if (action.type === 'move_project') {
                db.prepare('UPDATE notes SET project_id = ?, updated_at = ? WHERE id = ?').run(
                    action.projectId ?? null,
                    now,
                    id,
                );
                addActivity('note', id, 'updated', `Moved note ${row.title}`);
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'add_tag' || action.type === 'remove_tag') {
                applyTagChange(db, 'note', id, action.tagId, action.type === 'add_tag' ? 'add' : 'remove');
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'archive') {
                db.prepare('UPDATE notes SET archived_at = ?, updated_at = ? WHERE id = ?').run(
                    action.archived ? now : null,
                    now,
                    id,
                );
                addActivity(
                    'note',
                    id,
                    action.archived ? 'archived' : 'unarchived',
                    `${action.archived ? 'Archived' : 'Unarchived'} note ${row.title}`,
                );
                succeededIds.push(id);
                continue;
            }
            db.prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND locked = 0').run(
                now,
                now,
                id,
            );
            upsertEntityTrashEntry(db, {
                entityType: 'note',
                entityId: id,
                title: row.title || 'Untitled note',
                projectId: row.project_id,
                deletedAt: now,
            });
            addActivity('note', id, 'deleted', 'Moved note to trash');
            succeededIds.push(id);
        }
    });
    tx.immediate();

    return {
        requested: ids.length,
        succeededIds,
        failed,
        summary: formatSummary('Updated', succeededIds.length, failed.length),
    };
}

/**
 * Applies validated bulk mutations across selected Documents (preserving object storage blobs until Trash purge).
 */
export function executeBulkDocumentAction(
    db: Database.Database,
    rawIds: readonly string[],
    action: BulkDocumentAction,
    addActivity: (entityType: string, entityId: string, eventType: string, summary: string) => void,
): BulkActionResult {
    const ids = normalizeUniqueIds(rawIds);
    if (ids.length === 0) {
        return { requested: 0, succeededIds: [], failed: [], summary: 'No documents selected.' };
    }
    const now = new Date().toISOString();
    const succeededIds: string[] = [];
    const failed: BulkFailureItem[] = [];

    const tx = db.transaction(() => {
        if (action.type === 'move_project' && action.projectId) assertProjectActive(db, action.projectId);
        if (action.type === 'add_tag' || action.type === 'remove_tag') assertTagExists(db, action.tagId);

        for (const id of ids) {
            const row = db
                .prepare('SELECT id, project_id, title FROM documents WHERE id = ? AND deleted_at IS NULL')
                .get(id) as { id: string; project_id: string | null; title: string } | undefined;
            if (!row) {
                failed.push({ id, reason: 'Document not found or already deleted.' });
                continue;
            }
            if (action.type === 'move_project') {
                db.prepare('UPDATE documents SET project_id = ?, updated_at = ? WHERE id = ?').run(
                    action.projectId ?? null,
                    now,
                    id,
                );
                addActivity('document', id, 'updated', `Moved document ${row.title}`);
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'add_tag' || action.type === 'remove_tag') {
                applyTagChange(
                    db,
                    'document',
                    id,
                    action.tagId,
                    action.type === 'add_tag' ? 'add' : 'remove',
                );
                succeededIds.push(id);
                continue;
            }
            if (action.type === 'archive') {
                db.prepare('UPDATE documents SET archived_at = ?, updated_at = ? WHERE id = ?').run(
                    action.archived ? now : null,
                    now,
                    id,
                );
                addActivity(
                    'document',
                    id,
                    action.archived ? 'archived' : 'unarchived',
                    `${action.archived ? 'Archived' : 'Unarchived'} document ${row.title}`,
                );
                succeededIds.push(id);
                continue;
            }
            db.prepare('UPDATE documents SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
            upsertEntityTrashEntry(db, {
                entityType: 'document',
                entityId: id,
                title: row.title,
                projectId: row.project_id,
                deletedAt: now,
            });
            addActivity('document', id, 'deleted', 'Moved document to trash');
            succeededIds.push(id);
        }
    });
    tx.immediate();

    return {
        requested: ids.length,
        succeededIds,
        failed,
        summary: formatSummary('Updated', succeededIds.length, failed.length),
    };
}
