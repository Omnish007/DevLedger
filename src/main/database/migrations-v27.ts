import {
    semanticTaskTriggersSql,
    TASK_SEARCH_TRIGGERS,
} from './fts-schema.ts';

/**
 * Migration v27: makes `tasks.project_id` nullable with `ON DELETE SET NULL`
 * so users can delete a project while keeping its tasks unassigned ("No project").
 */
export const V27_MIGRATION = {
    version: 27,
    disableForeignKeys: true,
    sql: `
      PRAGMA foreign_keys = OFF;

      DROP TRIGGER IF EXISTS tasks_search_insert;
      DROP TRIGGER IF EXISTS tasks_search_update;
      DROP TRIGGER IF EXISTS tasks_search_delete;
      DROP TRIGGER IF EXISTS task_blockers_search_insert;
      DROP TRIGGER IF EXISTS task_blockers_search_update;
      DROP TRIGGER IF EXISTS task_blockers_search_delete;
      DROP TRIGGER IF EXISTS semantic_task_invalidate;
      DROP TRIGGER IF EXISTS semantic_task_delete;

      CREATE TABLE tasks_new (
        id TEXT PRIMARY KEY,
        project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
        parent_id TEXT REFERENCES tasks(id) ON DELETE RESTRICT,
        title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 240),
        description TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'not_started' CHECK(status IN ('not_started', 'in_progress', 'blocked', 'waiting', 'completed', 'cancelled')),
        priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low', 'medium', 'high', 'urgent')),
        due_at TEXT,
        due_date TEXT CHECK(due_date IS NULL OR (length(due_date) = 10 AND due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
        estimate_minutes INTEGER CHECK(estimate_minutes IS NULL OR estimate_minutes >= 0),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        archived_at TEXT
      );

      INSERT INTO tasks_new (
        id, project_id, parent_id, title, description, status, priority,
        due_at, due_date, estimate_minutes, created_at, updated_at, deleted_at, archived_at
      )
      SELECT
        id, project_id, parent_id, title, description, status, priority,
        due_at, due_date, estimate_minutes, created_at, updated_at, deleted_at, archived_at
      FROM tasks;

      DROP TABLE tasks;
      ALTER TABLE tasks_new RENAME TO tasks;

      CREATE INDEX tasks_project_status_due_idx ON tasks(project_id, status, due_at) WHERE deleted_at IS NULL;
      CREATE INDEX tasks_parent_idx ON tasks(parent_id) WHERE deleted_at IS NULL;
      CREATE INDEX tasks_due_date_updated_idx ON tasks(due_date, due_at, created_at) WHERE deleted_at IS NULL;
      CREATE INDEX tasks_project_status_due_date_idx ON tasks(project_id, status, due_date) WHERE deleted_at IS NULL;
      CREATE INDEX tasks_due_date_idx ON tasks(due_date) WHERE deleted_at IS NULL AND due_date IS NOT NULL;
      CREATE INDEX tasks_active_project_idx ON tasks(project_id, status, due_date) WHERE deleted_at IS NULL AND archived_at IS NULL;

      ${TASK_SEARCH_TRIGGERS.join('\n')}
      ${semanticTaskTriggersSql()}

      PRAGMA foreign_keys = ON;
    `,
};
