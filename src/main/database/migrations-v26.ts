import type Database from 'better-sqlite3';
import { buildNoteSearchFields } from '../../domain/search-text.ts';
import {
    buildContactSearchCreateSql,
    buildDocumentSearchCreateSql,
    buildNoteSearchCreateSql,
    buildNoteTrigramCreateSql,
    buildProjectSearchCreateSql,
    buildTaskSearchCreateSql,
    CONTACT_SEARCH_TRIGGERS,
    DOCUMENT_SEARCH_TRIGGERS,
    NOTE_FOLDER_PATH_SQL,
    NOTE_SEARCH_TRIGGERS,
    NOTE_TAGS_SQL,
    PROJECT_SEARCH_TRIGGERS,
    SECURE_DELETE_SQL,
    TASK_BLOCKERS_SQL,
    TASK_SEARCH_TRIGGERS,
} from './fts-schema.ts';

export const V26_MIGRATION = {
    version: 26,
    sql: `
      CREATE TABLE note_folders (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
        parent_id TEXT REFERENCES note_folders(id) ON DELETE CASCADE,
        name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE UNIQUE INDEX note_folders_unique_sibling_idx
        ON note_folders(coalesce(project_id, ''), coalesce(parent_id, ''), lower(name))
        WHERE deleted_at IS NULL;
      CREATE INDEX note_folders_tree_idx
        ON note_folders(project_id, parent_id, sort_order, name COLLATE NOCASE)
        WHERE deleted_at IS NULL;

      ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES note_folders(id) ON DELETE SET NULL;
      ALTER TABLE notes ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0 CHECK(is_pinned IN (0, 1));
      ALTER TABLE notes ADD COLUMN sort_order INTEGER;
      ALTER TABLE notes ADD COLUMN search_body TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN search_body_ready INTEGER NOT NULL DEFAULT 0 CHECK(search_body_ready IN (0, 1));
      ALTER TABLE notes ADD COLUMN search_identifiers TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN ai_summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE notes ADD COLUMN ai_key_facts_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE notes ADD COLUMN ai_search_terms_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE notes ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'active'
        CHECK(lifecycle_status IN ('active', 'proposed', 'accepted', 'superseded', 'deprecated', 'resolved'));
      ALTER TABLE notes ADD COLUMN superseded_by_id TEXT REFERENCES notes(id) ON DELETE SET NULL;
      ALTER TABLE notes ADD COLUMN meta_source_hash TEXT;
      CREATE INDEX notes_folder_idx
        ON notes(project_id, folder_id, is_pinned DESC, updated_at DESC)
        WHERE deleted_at IS NULL AND archived_at IS NULL;

      ALTER TABLE projects ADD COLUMN slug TEXT;
      ALTER TABLE projects ADD COLUMN aliases_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE projects ADD COLUMN cloud_mcp_allowed INTEGER NOT NULL DEFAULT 1 CHECK(cloud_mcp_allowed IN (0, 1));
      ALTER TABLE projects ADD COLUMN repo_path TEXT;

      ALTER TABLE activity_events ADD COLUMN actor_type TEXT NOT NULL DEFAULT 'human';
      ALTER TABLE activity_events ADD COLUMN actor_client TEXT;
      ALTER TABLE activity_events ADD COLUMN mcp_request_id TEXT;
      CREATE INDEX activity_events_actor_idx ON activity_events(actor_type, actor_client, created_at DESC);

      CREATE TABLE mcp_clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
        transport TEXT NOT NULL CHECK(transport IN ('stdio', 'http')),
        scopes_json TEXT NOT NULL DEFAULT '["devledger:read"]',
        project_ids_json TEXT,
        secret_mode TEXT NOT NULL DEFAULT 'none' CHECK(secret_mode IN ('none', 'meta_only', 'approval_required')),
        autonomy_mode TEXT NOT NULL DEFAULT 'smart_auto' CHECK(autonomy_mode IN ('manual', 'smart_auto', 'full_auto')),
        tool_profile TEXT NOT NULL DEFAULT 'compact' CHECK(tool_profile IN ('compact', 'full')),
        token_hash TEXT NOT NULL UNIQUE,
        enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
        last_used_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE mcp_pending_approvals (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES mcp_clients(id) ON DELETE CASCADE,
        tool_name TEXT NOT NULL,
        action_summary TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'denied', 'expired')),
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX mcp_approvals_status_idx ON mcp_pending_approvals(status, created_at DESC);

      CREATE TABLE mcp_idempotency_keys (
        client_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        response_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY(client_id, idempotency_key)
      ) WITHOUT ROWID;
      CREATE INDEX mcp_idempotency_expires_idx ON mcp_idempotency_keys(expires_at);

      -- Rebuild FTS5 virtual tables from single-source-of-truth definitions (Porter + prefix + secure-delete).
      DROP TRIGGER IF EXISTS notes_search_insert;
      DROP TRIGGER IF EXISTS notes_search_update;
      DROP TRIGGER IF EXISTS notes_search_delete;
      DROP TABLE IF EXISTS note_search;
      DROP TABLE IF EXISTS note_search_trigram;
      ${buildNoteSearchCreateSql()}
      ${SECURE_DELETE_SQL('note_search')}
      ${buildNoteTrigramCreateSql()}
      ${SECURE_DELETE_SQL('note_search_trigram')}
      ${NOTE_SEARCH_TRIGGERS.join('\n')}

      DROP TRIGGER IF EXISTS tasks_search_insert;
      DROP TRIGGER IF EXISTS tasks_search_update;
      DROP TRIGGER IF EXISTS tasks_search_delete;
      DROP TRIGGER IF EXISTS task_blockers_search_insert;
      DROP TRIGGER IF EXISTS task_blockers_search_update;
      DROP TRIGGER IF EXISTS task_blockers_search_delete;
      DROP TABLE IF EXISTS task_search;
      ${buildTaskSearchCreateSql()}
      ${SECURE_DELETE_SQL('task_search')}
      ${TASK_SEARCH_TRIGGERS.join('\n')}
      INSERT INTO task_search(task_id, project_id, title, description, blockers)
      SELECT id, project_id, title, description, ${TASK_BLOCKERS_SQL('id')}
      FROM tasks WHERE deleted_at IS NULL;

      DROP TRIGGER IF EXISTS projects_search_insert;
      DROP TRIGGER IF EXISTS projects_search_update;
      DROP TRIGGER IF EXISTS projects_search_delete;
      DROP TABLE IF EXISTS project_search;
      ${buildProjectSearchCreateSql()}
      ${SECURE_DELETE_SQL('project_search')}
      ${PROJECT_SEARCH_TRIGGERS.join('\n')}
      INSERT INTO project_search(project_id, name, aliases, description)
      SELECT id, name, coalesce(slug, '') || ' ' || coalesce(aliases_json, ''), description
      FROM projects WHERE deleted_at IS NULL;

      DROP TRIGGER IF EXISTS contacts_search_insert;
      DROP TRIGGER IF EXISTS contacts_search_update;
      DROP TRIGGER IF EXISTS contacts_search_delete;
      DROP TABLE IF EXISTS contact_search;
      ${buildContactSearchCreateSql()}
      ${SECURE_DELETE_SQL('contact_search')}
      ${CONTACT_SEARCH_TRIGGERS.join('\n')}
      INSERT INTO contact_search(contact_id, name, company, role, email, phone, notes, custom_attributes)
      SELECT id, name, company, role, email, phone, notes, custom_attributes_json
      FROM contacts WHERE deleted_at IS NULL;

      DROP TRIGGER IF EXISTS documents_search_insert;
      DROP TRIGGER IF EXISTS documents_search_update;
      DROP TRIGGER IF EXISTS documents_search_delete;
      DROP TABLE IF EXISTS document_search;
      ${buildDocumentSearchCreateSql()}
      ${SECURE_DELETE_SQL('document_search')}
      ${DOCUMENT_SEARCH_TRIGGERS.join('\n')}
      INSERT INTO document_search(document_id, project_id, title, content)
      SELECT id, coalesce(project_id, ''), title, extracted_text
      FROM documents WHERE status = 'indexed' AND deleted_at IS NULL AND is_encrypted = 0;

      ${SECURE_DELETE_SQL('semantic_chunk_search')}
    `,
};

/**
 * Idempotently populates `search_body` / `search_identifiers` for existing unlocked notes
 * that migrated from raw HTML storage, and refreshes their FTS5 entries without touching `updated_at`.
 */
export function backfillNoteSearchFields(db: Database.Database): number {
    const rows = db
        .prepare(
            `SELECT id, content FROM notes
             WHERE locked = 0 AND deleted_at IS NULL AND search_body_ready = 0`,
        )
        .all() as Array<{ id: string; content: string }>;

    const activeIds = db
        .prepare('SELECT id FROM notes WHERE locked = 0 AND deleted_at IS NULL')
        .all() as Array<{ id: string }>;
    const existingSearch = new Set(
        (db.prepare('SELECT note_id FROM note_search').all() as Array<{ note_id: string }>).map(
            (r) => r.note_id,
        ),
    );
    const existingTrigram = new Set(
        (db.prepare('SELECT note_id FROM note_search_trigram').all() as Array<{ note_id: string }>).map(
            (r) => r.note_id,
        ),
    );
    const missingSearchIds = activeIds.filter((r) => !existingSearch.has(r.id)).map((r) => r.id);
    const missingTrigramIds = activeIds.filter((r) => !existingTrigram.has(r.id)).map((r) => r.id);

    if (rows.length === 0 && missingSearchIds.length === 0 && missingTrigramIds.length === 0) {
        return 0;
    }

    const indexOneMissing = db.prepare(
        `INSERT INTO note_search(note_id, project_id, title, search_terms, key_facts, summary, folder_path, tags, search_body, search_identifiers)
         SELECT n.id, coalesce(n.project_id, ''), n.title,
             coalesce(n.ai_search_terms_json, ''), coalesce(n.ai_key_facts_json, ''), coalesce(n.ai_summary, ''),
             ${NOTE_FOLDER_PATH_SQL('n.folder_id')}, ${NOTE_TAGS_SQL('n.id')},
             CASE WHEN n.search_body_ready = 1 THEN n.search_body ELSE coalesce(n.content, '') END,
             coalesce(n.search_identifiers, '')
         FROM notes n
         WHERE n.id = ? AND n.locked = 0 AND n.deleted_at IS NULL`,
    );
    const indexOneMissingTrigram = db.prepare(
        `INSERT INTO note_search_trigram(note_id, project_id, title, search_body)
         SELECT n.id, coalesce(n.project_id, ''), n.title,
             CASE WHEN n.search_body_ready = 1 THEN n.search_body ELSE coalesce(n.content, '') END
         FROM notes n
         WHERE n.id = ? AND n.locked = 0 AND n.deleted_at IS NULL`,
    );

    const updateStmt = db.prepare(
        'UPDATE notes SET search_body = ?, search_body_ready = 1, search_identifiers = ? WHERE id = ? AND locked = 0',
    );
    const tx = db.transaction(() => {
        for (const row of rows) {
            const fields = buildNoteSearchFields(row.content);
            updateStmt.run(fields.searchBody, fields.searchIdentifiers, row.id);
        }
        for (const id of missingSearchIds) {
            indexOneMissing.run(id);
        }
        for (const id of missingTrigramIds) {
            indexOneMissingTrigram.run(id);
        }
    });
    tx.immediate();
    return rows.length;
}
