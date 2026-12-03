import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { EntityType } from '../../../shared/contracts.js';

const TRASH_RETENTION_DAYS = 30;

export function computeTrashRestoreUntil(deletedAtIso: string): string {
    const ms = Date.parse(deletedAtIso);
    const base = Number.isFinite(ms) ? ms : Date.now();
    return new Date(base + TRASH_RETENTION_DAYS * 86_400_000).toISOString();
}

/**
 * Inserts or updates the unified `entity_trash` snapshot record whenever an entity is soft-deleted.
 */
export function upsertEntityTrashEntry(
    db: Database.Database,
    input: {
        entityType: EntityType;
        entityId: string;
        title: string;
        projectId: string | null;
        deletedAt: string;
        metadata?: Record<string, unknown> | undefined;
    },
): void {
    const restoreUntil = computeTrashRestoreUntil(input.deletedAt);
    const snapshotJson = JSON.stringify({
        title: input.title,
        projectId: input.projectId,
        ...(input.metadata ?? {}),
    });
    db.prepare(
        `INSERT INTO entity_trash
         (id, entity_type, entity_id, deleted_at, restore_until, snapshot_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(entity_type, entity_id) DO UPDATE SET
           deleted_at = excluded.deleted_at,
           restore_until = excluded.restore_until,
           snapshot_json = excluded.snapshot_json`,
    ).run(randomUUID(), input.entityType, input.entityId, input.deletedAt, restoreUntil, snapshotJson);
}

/**
 * Stops any active timer associated with a task cleanly before trashing or hard-deleting.
 */
export function closeActiveTimerForTask(db: Database.Database, taskId: string, endedAtIso: string): void {
    const active = db
        .prepare('SELECT id, started_at FROM time_entries WHERE task_id = ? AND is_active = 1')
        .get(taskId) as { id: string; started_at: string } | undefined;
    if (!active) return;
    const startMs = Date.parse(active.started_at);
    const endMs = Date.parse(endedAtIso);
    const seconds =
        Number.isFinite(startMs) && Number.isFinite(endMs)
            ? Math.max(0, Math.floor((endMs - startMs) / 1_000))
            : 0;
    db.prepare(
        'UPDATE time_entries SET is_active = 0, ended_at = ?, duration_seconds = ? WHERE id = ? AND is_active = 1',
    ).run(endedAtIso, seconds, active.id);
}
