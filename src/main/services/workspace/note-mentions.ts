import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { EntityType } from '../../../shared/contracts.js';
import { extractMentionRefsFromHtml } from '../../../domain/entity-mentions.ts';

const ACTIVE_TABLE_BY_ENTITY: Record<EntityType, string> = {
    project: 'projects',
    note: 'notes',
    task: 'tasks',
    document: 'documents',
    contact: 'contacts',
};

function targetIsActive(db: Database.Database, entityType: EntityType, entityId: string): boolean {
    const table = ACTIVE_TABLE_BY_ENTITY[entityType];
    if (!table) return false;
    const row = db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(entityId);
    return Boolean(row);
}

/**
 * Reconciles `entity_links` (`relationship = 'mention'`) for a note against
 * structured `@mention` chips currently present in its persisted HTML body.
 */
export function syncNoteMentionLinks(db: Database.Database, noteId: string, html: string, now: string): void {
    const refs = extractMentionRefsFromHtml(html).filter(
        (ref) =>
            !(ref.entityType === 'note' && ref.id === noteId) && targetIsActive(db, ref.entityType, ref.id),
    );
    const desiredKeys = new Set(refs.map((ref) => `${ref.entityType}:${ref.id}`));

    const existing = db
        .prepare(
            `SELECT id, target_type, target_id FROM entity_links
             WHERE source_type = 'note' AND source_id = ? AND relationship = 'mention'`,
        )
        .all(noteId) as Array<{ id: string; target_type: EntityType; target_id: string }>;

    const existingKeys = new Set<string>();
    const deleteStmt = db.prepare('DELETE FROM entity_links WHERE id = ?');
    for (const row of existing) {
        const key = `${row.target_type}:${row.target_id}`;
        if (!desiredKeys.has(key)) {
            deleteStmt.run(row.id);
        } else {
            existingKeys.add(key);
        }
    }

    const insertStmt = db.prepare(
        `INSERT OR IGNORE INTO entity_links
         (id, source_type, source_id, target_type, target_id, relationship, created_at)
         VALUES (?, 'note', ?, ?, ?, 'mention', ?)`,
    );
    for (const ref of refs) {
        const key = `${ref.entityType}:${ref.id}`;
        if (existingKeys.has(key)) continue;
        insertStmt.run(randomUUID(), noteId, ref.entityType, ref.id, now);
    }
}
