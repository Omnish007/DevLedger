import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { BUILTIN_NOTE_TEMPLATES, mergeNoteTemplates } from '../../../domain/note-templates.ts';
import type { NoteTemplateInput, NoteTemplateRecord } from '../../../shared/contracts.js';
import { nowIso } from './base.ts';

function mapCustomTemplate(row: Record<string, unknown>): NoteTemplateRecord {
    return {
        id: String(row['id']),
        name: String(row['name']),
        category: String(row['category'] || 'Custom'),
        description: String(row['description'] ?? ''),
        contentMarkdown: String(row['content_markdown'] ?? ''),
        keywords: [String(row['category'] || 'custom').toLowerCase()],
        builtIn: false,
        createdAt: String(row['created_at']),
        updatedAt: String(row['updated_at']),
    };
}

export function listAllNoteTemplates(db: Database.Database): NoteTemplateRecord[] {
    const rows = db
        .prepare('SELECT * FROM note_templates ORDER BY name COLLATE NOCASE LIMIT 200')
        .all() as Array<Record<string, unknown>>;
    return mergeNoteTemplates(rows.map(mapCustomTemplate));
}

export function createCustomNoteTemplate(
    db: Database.Database,
    input: NoteTemplateInput,
): NoteTemplateRecord {
    const name = input.name.trim();
    if (!name || name.length > 120) throw new Error('Template name must be 1 to 120 characters.');
    const category = (input.category ?? 'Custom').trim().slice(0, 60) || 'Custom';
    const description = (input.description ?? '').trim().slice(0, 300);
    const contentMarkdown = input.contentMarkdown;
    if (!contentMarkdown.trim() || contentMarkdown.length > 200_000) {
        throw new Error('Template markdown content must be between 1 and 200,000 characters.');
    }
    const id = randomUUID();
    const now = nowIso();
    db.prepare(
        `INSERT INTO note_templates (id, name, category, description, content_markdown, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, name, category, description, contentMarkdown, now, now);
    const row = db.prepare('SELECT * FROM note_templates WHERE id = ?').get(id) as Record<string, unknown>;
    return mapCustomTemplate(row);
}

export function updateCustomNoteTemplate(
    db: Database.Database,
    id: string,
    input: Partial<NoteTemplateInput>,
): NoteTemplateRecord {
    if (BUILTIN_NOTE_TEMPLATES.some((t) => t.id === id)) {
        throw new Error('Built-in templates cannot be modified directly. Duplicate it as a custom template.');
    }
    const existing = db.prepare('SELECT * FROM note_templates WHERE id = ?').get(id) as
        Record<string, unknown> | undefined;
    if (!existing) throw new Error('Template not found.');
    const name = input.name !== undefined ? input.name.trim() : String(existing['name']);
    if (!name || name.length > 120) throw new Error('Template name must be 1 to 120 characters.');
    const category =
        input.category !== undefined
            ? input.category.trim().slice(0, 60) || 'Custom'
            : String(existing['category']);
    const description =
        input.description !== undefined
            ? input.description.trim().slice(0, 300)
            : String(existing['description']);
    const contentMarkdown =
        input.contentMarkdown !== undefined ? input.contentMarkdown : String(existing['content_markdown']);
    if (!contentMarkdown.trim() || contentMarkdown.length > 200_000) {
        throw new Error('Template markdown content must be between 1 and 200,000 characters.');
    }
    const now = nowIso();
    db.prepare(
        `UPDATE note_templates
         SET name = ?, category = ?, description = ?, content_markdown = ?, updated_at = ?
         WHERE id = ?`,
    ).run(name, category, description, contentMarkdown, now, id);
    const row = db.prepare('SELECT * FROM note_templates WHERE id = ?').get(id) as Record<string, unknown>;
    return mapCustomTemplate(row);
}

export function deleteCustomNoteTemplate(db: Database.Database, id: string): void {
    if (BUILTIN_NOTE_TEMPLATES.some((t) => t.id === id)) {
        throw new Error('Built-in templates cannot be deleted.');
    }
    const result = db.prepare('DELETE FROM note_templates WHERE id = ?').run(id);
    if (result.changes === 0) throw new Error('Template not found.');
}
