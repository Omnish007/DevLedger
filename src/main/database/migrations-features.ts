export const FEATURE_MIGRATIONS = [
    {
        version: 21,
        sql: `
      ALTER TABLE notes ADD COLUMN archived_at TEXT;
      ALTER TABLE tasks ADD COLUMN archived_at TEXT;
      ALTER TABLE documents ADD COLUMN archived_at TEXT;
      CREATE INDEX notes_active_updated_idx
        ON notes(updated_at DESC, id DESC)
        WHERE deleted_at IS NULL AND archived_at IS NULL;
      CREATE INDEX tasks_active_project_idx
        ON tasks(project_id, status, due_date)
        WHERE deleted_at IS NULL AND archived_at IS NULL;
      CREATE INDEX documents_active_updated_idx
        ON documents(updated_at DESC)
        WHERE deleted_at IS NULL AND archived_at IS NULL;
    `,
    },
    {
        version: 22,
        sql: `
      ALTER TABLE entity_links ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';
      CREATE INDEX entity_links_rel_idx ON entity_links(source_type, source_id, relationship);
    `,
    },
    {
        version: 23,
        sql: `
      DELETE FROM entity_trash
      WHERE rowid NOT IN (
        SELECT max(rowid) FROM entity_trash GROUP BY entity_type, entity_id
      );
      CREATE UNIQUE INDEX IF NOT EXISTS entity_trash_unique_entity_idx
        ON entity_trash(entity_type, entity_id);
      CREATE INDEX IF NOT EXISTS entity_trash_type_deleted_idx
        ON entity_trash(entity_type, deleted_at DESC);

      INSERT OR IGNORE INTO entity_trash (id, entity_type, entity_id, deleted_at, snapshot_json)
      SELECT lower(hex(randomblob(16))), 'project', id, deleted_at,
        json_object('title', name, 'status', status, 'type', type)
      FROM projects WHERE deleted_at IS NOT NULL;

      INSERT OR IGNORE INTO entity_trash (id, entity_type, entity_id, deleted_at, snapshot_json)
      SELECT lower(hex(randomblob(16))), 'note', id, deleted_at,
        json_object('title', CASE WHEN locked = 1 THEN 'Locked note' ELSE title END, 'projectId', project_id, 'locked', locked)
      FROM notes WHERE deleted_at IS NOT NULL;

      INSERT OR IGNORE INTO entity_trash (id, entity_type, entity_id, deleted_at, snapshot_json)
      SELECT lower(hex(randomblob(16))), 'task', id, deleted_at,
        json_object('title', title, 'projectId', project_id, 'status', status, 'priority', priority)
      FROM tasks WHERE deleted_at IS NOT NULL;

      INSERT OR IGNORE INTO entity_trash (id, entity_type, entity_id, deleted_at, snapshot_json)
      SELECT lower(hex(randomblob(16))), 'document', id, deleted_at,
        json_object('title', title, 'originalName', original_name, 'projectId', project_id, 'encrypted', is_encrypted)
      FROM documents WHERE deleted_at IS NOT NULL;

      INSERT OR IGNORE INTO entity_trash (id, entity_type, entity_id, deleted_at, snapshot_json)
      SELECT lower(hex(randomblob(16))), 'contact', id, deleted_at,
        json_object('title', name, 'company', company, 'role', role)
      FROM contacts WHERE deleted_at IS NOT NULL;
    `,
    },
    {
        version: 24,
        sql: `
      CREATE TABLE note_secret_blocks (
        id TEXT PRIMARY KEY,
        note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        label TEXT NOT NULL DEFAULT 'Secret' CHECK(length(trim(label)) BETWEEN 1 AND 120),
        kind TEXT NOT NULL DEFAULT 'generic' CHECK(kind IN ('env', 'ssh', 'token', 'credentials', 'database', 'deployment', 'generic')),
        ciphertext BLOB NOT NULL,
        nonce TEXT NOT NULL,
        tag TEXT NOT NULL,
        cipher_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
      CREATE INDEX note_secret_blocks_note_idx
        ON note_secret_blocks(note_id)
        WHERE deleted_at IS NULL;
    `,
    },
    {
        version: 25,
        sql: `
      CREATE TABLE note_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 120),
        category TEXT NOT NULL DEFAULT 'Custom' CHECK(length(trim(category)) BETWEEN 1 AND 60),
        description TEXT NOT NULL DEFAULT '',
        content_markdown TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX note_templates_name_idx ON note_templates(name COLLATE NOCASE);
    `,
    },
];
