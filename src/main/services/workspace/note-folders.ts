import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { NoteFolderRecord } from '../../../shared/contracts.js';
import { nowIso } from './base.ts';

export const DEFAULT_PROJECT_FOLDERS: readonly string[] = [
    'Architecture/ADRs',
    'Architecture/RFCs',
    'Meetings',
    'Runbooks',
    'Operations/Postmortems',
];

function mapFolder(row: Record<string, unknown>): NoteFolderRecord {
    return {
        id: String(row['id']),
        projectId: row['project_id'] ? String(row['project_id']) : null,
        parentId: row['parent_id'] ? String(row['parent_id']) : null,
        name: String(row['name']),
        sortOrder: Number(row['sort_order'] ?? 0),
        createdAt: String(row['created_at']),
        updatedAt: String(row['updated_at']),
    };
}

function cleanFolderName(name: string): string {
    const trimmed = name.trim().replace(/[/\\]+/g, '-');
    if (!trimmed) throw new Error('Folder name is required.');
    if (trimmed.length > 120) throw new Error('Folder name must be 120 characters or fewer.');
    return trimmed;
}

export function listNoteFolders(
    db: Database.Database,
    projectId: string | null | undefined,
): NoteFolderRecord[] {
    const rows =
        projectId === undefined
            ? (db
                  .prepare(
                      'SELECT * FROM note_folders WHERE deleted_at IS NULL ORDER BY project_id, sort_order, name COLLATE NOCASE',
                  )
                  .all() as Array<Record<string, unknown>>)
            : (db
                  .prepare(
                      `SELECT * FROM note_folders
                       WHERE deleted_at IS NULL AND ((? IS NULL AND project_id IS NULL) OR project_id = ?)
                       ORDER BY sort_order, name COLLATE NOCASE`,
                  )
                  .all(projectId, projectId) as Array<Record<string, unknown>>);
    return rows.map(mapFolder);
}

export function getFolderBreadcrumbPath(db: Database.Database, folderId: string | null): string | null {
    if (!folderId) return null;
    const row = db
        .prepare(
            `WITH RECURSIVE fp(id, parent_id, path, depth) AS (
                SELECT id, parent_id, name, 0 FROM note_folders WHERE id = ? AND deleted_at IS NULL
                UNION ALL
                SELECT nf.id, nf.parent_id, nf.name || '/' || fp.path, fp.depth + 1
                FROM note_folders nf JOIN fp ON nf.id = fp.parent_id
                WHERE nf.deleted_at IS NULL AND fp.depth < 12
            )
            SELECT path FROM fp WHERE parent_id IS NULL LIMIT 1`,
        )
        .get(folderId) as { path: string } | undefined;
    return row?.path ?? null;
}

function assertFolderExists(
    db: Database.Database,
    folderId: string,
): { id: string; project_id: string | null; parent_id: string | null; name: string } {
    const row = db
        .prepare(
            'SELECT id, project_id, parent_id, name FROM note_folders WHERE id = ? AND deleted_at IS NULL',
        )
        .get(folderId) as
        { id: string; project_id: string | null; parent_id: string | null; name: string } | undefined;
    if (!row) throw new Error('Folder not found.');
    return row;
}

function collectDescendantFolderIds(db: Database.Database, rootId: string): string[] {
    const rows = db
        .prepare(
            `WITH RECURSIVE sub(id) AS (
                SELECT id FROM note_folders WHERE id = ? AND deleted_at IS NULL
                UNION ALL
                SELECT nf.id FROM note_folders nf JOIN sub ON nf.parent_id = sub.id WHERE nf.deleted_at IS NULL
            )
            SELECT id FROM sub`,
        )
        .all(rootId) as Array<{ id: string }>;
    return rows.map((r) => r.id);
}

function refreshNotesFtsForFolders(db: Database.Database, folderIds: readonly string[]): void {
    if (!folderIds.length) return;
    const ph = folderIds.map(() => '?').join(',');
    // Touching `notes.folder_id` to its own value fires `notes_search_update` without altering `updated_at`.
    db.prepare(
        `UPDATE notes SET folder_id = folder_id WHERE folder_id IN (${ph}) AND deleted_at IS NULL`,
    ).run(...folderIds);
}

export function createNoteFolder(
    db: Database.Database,
    input: { projectId?: string | null | undefined; parentId?: string | null | undefined; name: string },
): NoteFolderRecord {
    const name = cleanFolderName(input.name);
    let projectId = input.projectId ?? null;
    const parentId = input.parentId ?? null;
    if (parentId) {
        const parent = assertFolderExists(db, parentId);
        projectId = parent.project_id;
    } else if (projectId) {
        const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL').get(projectId);
        if (!proj) throw new Error('Project not found.');
    }
    const existing = db
        .prepare(
            `SELECT * FROM note_folders
             WHERE deleted_at IS NULL AND coalesce(project_id, '') = coalesce(?, '')
               AND coalesce(parent_id, '') = coalesce(?, '') AND lower(name) = lower(?)`,
        )
        .get(projectId, parentId, name) as Record<string, unknown> | undefined;
    if (existing) throw new Error(`Folder “${name}” already exists here.`);
    const id = randomUUID();
    const now = nowIso();
    const nextSort = Number(
        (
            db
                .prepare(
                    `SELECT coalesce(max(sort_order), -1) + 1 AS next FROM note_folders
                     WHERE deleted_at IS NULL AND coalesce(project_id, '') = coalesce(?, '')
                       AND coalesce(parent_id, '') = coalesce(?, '')`,
                )
                .get(projectId, parentId) as { next: number }
        ).next,
    );
    db.prepare(
        `INSERT INTO note_folders (id, project_id, parent_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, projectId, parentId, name, nextSort, now, now);
    return mapFolder(
        db.prepare('SELECT * FROM note_folders WHERE id = ?').get(id) as Record<string, unknown>,
    );
}

export function renameNoteFolder(db: Database.Database, id: string, name: string): NoteFolderRecord {
    const cleaned = cleanFolderName(name);
    const current = assertFolderExists(db, id);
    const conflict = db
        .prepare(
            `SELECT id FROM note_folders
             WHERE deleted_at IS NULL AND id <> ?
               AND coalesce(project_id, '') = coalesce(?, '')
               AND coalesce(parent_id, '') = coalesce(?, '') AND lower(name) = lower(?)`,
        )
        .get(id, current.project_id, current.parent_id, cleaned);
    if (conflict) throw new Error(`Folder “${cleaned}” already exists here.`);
    const now = nowIso();
    const tx = db.transaction(() => {
        db.prepare('UPDATE note_folders SET name = ?, updated_at = ? WHERE id = ?').run(cleaned, now, id);
        refreshNotesFtsForFolders(db, collectDescendantFolderIds(db, id));
    });
    tx.immediate();
    return mapFolder(
        db.prepare('SELECT * FROM note_folders WHERE id = ?').get(id) as Record<string, unknown>,
    );
}

export function moveNoteFolder(
    db: Database.Database,
    id: string,
    target: { projectId?: string | null | undefined; parentId?: string | null | undefined },
): NoteFolderRecord {
    const current = assertFolderExists(db, id);
    const nextParentId = target.parentId === undefined ? current.parent_id : target.parentId;
    let nextProjectId = target.projectId === undefined ? current.project_id : target.projectId;
    if (nextParentId) {
        if (nextParentId === id) throw new Error('A folder cannot be moved inside itself.');
        const parent = assertFolderExists(db, nextParentId);
        const descendants = new Set(collectDescendantFolderIds(db, id));
        if (descendants.has(nextParentId)) {
            throw new Error('A folder cannot be moved inside one of its own subfolders.');
        }
        nextProjectId = parent.project_id;
    } else if (nextProjectId) {
        const proj = db
            .prepare('SELECT id FROM projects WHERE id = ? AND deleted_at IS NULL')
            .get(nextProjectId);
        if (!proj) throw new Error('Target project not found.');
    }
    const conflict = db
        .prepare(
            `SELECT id FROM note_folders
             WHERE deleted_at IS NULL AND id <> ?
               AND coalesce(project_id, '') = coalesce(?, '')
               AND coalesce(parent_id, '') = coalesce(?, '') AND lower(name) = lower(?)`,
        )
        .get(id, nextProjectId, nextParentId, current.name);
    if (conflict) throw new Error(`A folder named “${current.name}” already exists at the destination.`);

    const now = nowIso();
    const tx = db.transaction(() => {
        const subtreeIds = collectDescendantFolderIds(db, id);
        db.prepare('UPDATE note_folders SET project_id = ?, parent_id = ?, updated_at = ? WHERE id = ?').run(
            nextProjectId,
            nextParentId,
            now,
            id,
        );
        if (nextProjectId !== current.project_id && subtreeIds.length) {
            const ph = subtreeIds.map(() => '?').join(',');
            db.prepare(
                `UPDATE note_folders SET project_id = ?, updated_at = ? WHERE id IN (${ph}) AND id <> ?`,
            ).run(nextProjectId, now, ...subtreeIds, id);
            db.prepare(
                `UPDATE notes SET project_id = ?, updated_at = ? WHERE folder_id IN (${ph}) AND deleted_at IS NULL`,
            ).run(nextProjectId, now, ...subtreeIds);
        } else {
            refreshNotesFtsForFolders(db, subtreeIds);
        }
    });
    tx.immediate();
    return mapFolder(
        db.prepare('SELECT * FROM note_folders WHERE id = ?').get(id) as Record<string, unknown>,
    );
}

/** Deletes a folder by reparenting child notes/subfolders up to its parent (safe, zero silent data loss). */
export function deleteNoteFolder(
    db: Database.Database,
    id: string,
    mode: 'reparent_notes' | 'trash_notes' = 'reparent_notes',
): { movedNotes: number; deletedFolders: number } {
    const current = assertFolderExists(db, id);
    const now = nowIso();
    let movedNotes = 0;
    let deletedFolders = 0;
    const tx = db.transaction(() => {
        const subtreeIds = collectDescendantFolderIds(db, id);
        const ph = subtreeIds.map(() => '?').join(',');
        if (mode === 'trash_notes') {
            const noteResult = db
                .prepare(
                    `UPDATE notes SET deleted_at = ?, updated_at = ?
                     WHERE folder_id IN (${ph}) AND deleted_at IS NULL AND locked = 0`,
                )
                .run(now, now, ...subtreeIds);
            movedNotes = Number(noteResult.changes);
            // Reparent any locked notes safely so protected content is never orphaned or silently deleted.
            db.prepare(
                `UPDATE notes SET folder_id = ?, updated_at = ?
                 WHERE folder_id IN (${ph}) AND deleted_at IS NULL AND locked = 1`,
            ).run(current.parent_id, now, ...subtreeIds);
            const fRes = db
                .prepare(`UPDATE note_folders SET deleted_at = ?, updated_at = ? WHERE id IN (${ph})`)
                .run(now, now, ...subtreeIds);
            deletedFolders = Number(fRes.changes);
        } else {
            const noteResult = db
                .prepare(
                    `UPDATE notes SET folder_id = ?, updated_at = ?
                     WHERE folder_id = ? AND deleted_at IS NULL`,
                )
                .run(current.parent_id, now, id);
            movedNotes = Number(noteResult.changes);
            db.prepare(
                'UPDATE note_folders SET parent_id = ?, updated_at = ? WHERE parent_id = ? AND deleted_at IS NULL',
            ).run(current.parent_id, now, id);
            db.prepare('UPDATE note_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
                now,
                now,
                id,
            );
            deletedFolders = 1;
            refreshNotesFtsForFolders(
                db,
                subtreeIds.filter((fid) => fid !== id),
            );
        }
    });
    tx.immediate();
    return { movedNotes, deletedFolders };
}

/** Ensures a nested folder path like `"Architecture/ADRs"` exists inside a project (or Inbox when null). */
export function ensureFolderPath(
    db: Database.Database,
    projectId: string | null,
    folderPath: string,
): NoteFolderRecord {
    const segments = folderPath
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean);
    if (!segments.length) throw new Error('Folder path cannot be empty.');
    let parentId: string | null = null;
    let last: NoteFolderRecord | null = null;
    for (const seg of segments) {
        const existing = db
            .prepare(
                `SELECT * FROM note_folders
                 WHERE deleted_at IS NULL AND coalesce(project_id, '') = coalesce(?, '')
                   AND coalesce(parent_id, '') = coalesce(?, '') AND lower(name) = lower(?)`,
            )
            .get(projectId, parentId, seg) as Record<string, unknown> | undefined;
        if (existing) {
            last = mapFolder(existing);
        } else {
            last = createNoteFolder(db, { projectId, parentId, name: seg });
        }
        parentId = last.id;
    }
    return last!;
}

export function ensureDefaultProjectFolders(db: Database.Database, projectId: string): NoteFolderRecord[] {
    return DEFAULT_PROJECT_FOLDERS.map((path) => ensureFolderPath(db, projectId, path));
}
