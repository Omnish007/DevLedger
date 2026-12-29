/**
 * Single source of truth for DevLedger FTS5 virtual tables, rebuild SQL, and triggers.
 * Imported by both Migration v26 and `maintenance-search-specs.ts` so schema cannot drift.
 */

export const FTS_TOKENIZER_PROSE = "tokenize='porter unicode61 remove_diacritics 2', prefix='2 3'";
export const FTS_TOKENIZER_TRIGRAM = "tokenize='trigram case_sensitive 0'";

export const NOTE_SEARCH_BODY_EXPR = (alias: string): string =>
    `CASE WHEN ${alias}.search_body_ready = 1 THEN ${alias}.search_body ELSE coalesce(${alias}.content, '') END`;

export function buildNoteSearchCreateSql(tableName = 'note_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        note_id UNINDEXED,
        project_id UNINDEXED,
        title,
        search_terms,
        key_facts,
        summary,
        folder_path,
        tags,
        search_body,
        search_identifiers,
        ${FTS_TOKENIZER_PROSE}
    );`;
}

export function buildNoteTrigramCreateSql(tableName = 'note_search_trigram'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        note_id UNINDEXED,
        project_id UNINDEXED,
        title,
        search_body,
        ${FTS_TOKENIZER_TRIGRAM}
    );`;
}

export function buildTaskSearchCreateSql(tableName = 'task_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        task_id UNINDEXED,
        project_id UNINDEXED,
        title,
        description,
        blockers,
        ${FTS_TOKENIZER_PROSE}
    );`;
}

export function buildProjectSearchCreateSql(tableName = 'project_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        project_id UNINDEXED,
        name,
        aliases,
        description,
        ${FTS_TOKENIZER_PROSE}
    );`;
}

export function buildContactSearchCreateSql(tableName = 'contact_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        contact_id UNINDEXED,
        name,
        company,
        role,
        email,
        phone,
        notes,
        custom_attributes,
        ${FTS_TOKENIZER_PROSE}
    );`;
}

export function buildDocumentSearchCreateSql(tableName = 'document_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        document_id UNINDEXED,
        project_id UNINDEXED,
        title,
        content,
        ${FTS_TOKENIZER_PROSE}
    );`;
}

export function buildSemanticChunkSearchCreateSql(tableName = 'semantic_chunk_search'): string {
    return `CREATE VIRTUAL TABLE ${tableName} USING fts5(
        chunk_id UNINDEXED,
        title,
        content,
        tokenize='unicode61 remove_diacritics 2'
    );`;
}

export const SECURE_DELETE_SQL = (tableName: string): string =>
    `INSERT INTO ${tableName}(${tableName}, rank) VALUES('secure-delete', 1);`;

/** SQL expression computing a note's folder breadcrumb path (up to 6 levels deep). */
export const NOTE_FOLDER_PATH_SQL = (folderIdExpr: string): string => `coalesce((
    WITH RECURSIVE fp(id, parent_id, path, depth) AS (
        SELECT id, parent_id, name, 0 FROM note_folders WHERE id = ${folderIdExpr} AND deleted_at IS NULL
        UNION ALL
        SELECT nf.id, nf.parent_id, nf.name || '/' || fp.path, fp.depth + 1
        FROM note_folders nf JOIN fp ON nf.id = fp.parent_id
        WHERE nf.deleted_at IS NULL AND fp.depth < 6
    )
    SELECT path FROM fp WHERE parent_id IS NULL LIMIT 1
), '')`;

/** SQL expression joining a note's tags for FTS indexing. */
export const NOTE_TAGS_SQL = (noteIdExpr: string): string => `coalesce((
    SELECT group_concat(tg.name, ' ')
    FROM entity_tags et JOIN tags tg ON tg.id = et.tag_id
    WHERE et.entity_type = 'note' AND et.entity_id = ${noteIdExpr}
), '')`;

/** SQL expression concatenating a task's blocker reasons and resolution notes for FTS indexing. */
export const TASK_BLOCKERS_SQL = (taskIdExpr: string): string => `coalesce((
    SELECT group_concat(tb.reason || ' ' || coalesce(tb.resolution_note, ''), ' ')
    FROM task_blockers tb WHERE tb.task_id = ${taskIdExpr}
), '')`;

export const NOTE_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER notes_search_insert AFTER INSERT ON notes WHEN new.locked = 0 AND new.deleted_at IS NULL BEGIN
        INSERT INTO note_search(note_id, project_id, title, search_terms, key_facts, summary, folder_path, tags, search_body, search_identifiers)
        VALUES(
            new.id, coalesce(new.project_id, ''), new.title,
            coalesce(new.ai_search_terms_json, ''), coalesce(new.ai_key_facts_json, ''), coalesce(new.ai_summary, ''),
            ${NOTE_FOLDER_PATH_SQL('new.folder_id')}, ${NOTE_TAGS_SQL('new.id')},
            ${NOTE_SEARCH_BODY_EXPR('new')}, coalesce(new.search_identifiers, '')
        );
        INSERT INTO note_search_trigram(note_id, project_id, title, search_body)
        VALUES(new.id, coalesce(new.project_id, ''), new.title, ${NOTE_SEARCH_BODY_EXPR('new')});
    END;`,
    `CREATE TRIGGER notes_search_update AFTER UPDATE ON notes BEGIN
        DELETE FROM note_search WHERE note_id = old.id;
        DELETE FROM note_search_trigram WHERE note_id = old.id;
        INSERT INTO note_search(note_id, project_id, title, search_terms, key_facts, summary, folder_path, tags, search_body, search_identifiers)
        SELECT new.id, coalesce(new.project_id, ''), new.title,
            coalesce(new.ai_search_terms_json, ''), coalesce(new.ai_key_facts_json, ''), coalesce(new.ai_summary, ''),
            ${NOTE_FOLDER_PATH_SQL('new.folder_id')}, ${NOTE_TAGS_SQL('new.id')},
            ${NOTE_SEARCH_BODY_EXPR('new')}, coalesce(new.search_identifiers, '')
        WHERE new.locked = 0 AND new.deleted_at IS NULL;
        INSERT INTO note_search_trigram(note_id, project_id, title, search_body)
        SELECT new.id, coalesce(new.project_id, ''), new.title, ${NOTE_SEARCH_BODY_EXPR('new')}
        WHERE new.locked = 0 AND new.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER notes_search_delete AFTER DELETE ON notes BEGIN
        DELETE FROM note_search WHERE note_id = old.id;
        DELETE FROM note_search_trigram WHERE note_id = old.id;
    END;`,
];

export const TASK_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER tasks_search_insert AFTER INSERT ON tasks WHEN new.deleted_at IS NULL BEGIN
        INSERT INTO task_search(task_id, project_id, title, description, blockers)
        VALUES(new.id, coalesce(new.project_id, ''), new.title, new.description, ${TASK_BLOCKERS_SQL('new.id')});
    END;`,
    `CREATE TRIGGER tasks_search_update AFTER UPDATE ON tasks BEGIN
        DELETE FROM task_search WHERE task_id = old.id;
        INSERT INTO task_search(task_id, project_id, title, description, blockers)
        SELECT new.id, coalesce(new.project_id, ''), new.title, new.description, ${TASK_BLOCKERS_SQL('new.id')}
        WHERE new.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER tasks_search_delete AFTER DELETE ON tasks BEGIN
        DELETE FROM task_search WHERE task_id = old.id;
    END;`,
    `CREATE TRIGGER task_blockers_search_insert AFTER INSERT ON task_blockers BEGIN
        DELETE FROM task_search WHERE task_id = new.task_id;
        INSERT INTO task_search(task_id, project_id, title, description, blockers)
        SELECT t.id, coalesce(t.project_id, ''), t.title, t.description, ${TASK_BLOCKERS_SQL('t.id')}
        FROM tasks t WHERE t.id = new.task_id AND t.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER task_blockers_search_update AFTER UPDATE ON task_blockers BEGIN
        DELETE FROM task_search WHERE task_id = new.task_id;
        INSERT INTO task_search(task_id, project_id, title, description, blockers)
        SELECT t.id, coalesce(t.project_id, ''), t.title, t.description, ${TASK_BLOCKERS_SQL('t.id')}
        FROM tasks t WHERE t.id = new.task_id AND t.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER task_blockers_search_delete AFTER DELETE ON task_blockers BEGIN
        DELETE FROM task_search WHERE task_id = old.task_id;
        INSERT INTO task_search(task_id, project_id, title, description, blockers)
        SELECT t.id, coalesce(t.project_id, ''), t.title, t.description, ${TASK_BLOCKERS_SQL('t.id')}
        FROM tasks t WHERE t.id = old.task_id AND t.deleted_at IS NULL;
    END;`,
];

export function semanticTaskTriggersSql(): string {
    return `
      CREATE TRIGGER semantic_task_invalidate AFTER UPDATE ON tasks BEGIN
        DELETE FROM semantic_chunks WHERE source_type = 'task' AND source_id = old.id;
      END;
      CREATE TRIGGER semantic_task_delete AFTER DELETE ON tasks BEGIN
        DELETE FROM semantic_chunks WHERE source_type = 'task' AND source_id = old.id;
      END;
    `;
}

export const PROJECT_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER projects_search_insert AFTER INSERT ON projects WHEN new.deleted_at IS NULL BEGIN
        INSERT INTO project_search(project_id, name, aliases, description)
        VALUES(new.id, new.name, coalesce(new.slug, '') || ' ' || coalesce(new.aliases_json, ''), new.description);
    END;`,
    `CREATE TRIGGER projects_search_update AFTER UPDATE ON projects BEGIN
        DELETE FROM project_search WHERE project_id = old.id;
        INSERT INTO project_search(project_id, name, aliases, description)
        SELECT new.id, new.name, coalesce(new.slug, '') || ' ' || coalesce(new.aliases_json, ''), new.description
        WHERE new.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER projects_search_delete AFTER DELETE ON projects BEGIN
        DELETE FROM project_search WHERE project_id = old.id;
    END;`,
];

export const CONTACT_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER contacts_search_insert AFTER INSERT ON contacts WHEN new.deleted_at IS NULL BEGIN
        INSERT INTO contact_search(contact_id, name, company, role, email, phone, notes, custom_attributes)
        VALUES(new.id, new.name, new.company, new.role, new.email, new.phone, new.notes, new.custom_attributes_json);
    END;`,
    `CREATE TRIGGER contacts_search_update AFTER UPDATE ON contacts BEGIN
        DELETE FROM contact_search WHERE contact_id = old.id;
        INSERT INTO contact_search(contact_id, name, company, role, email, phone, notes, custom_attributes)
        SELECT new.id, new.name, new.company, new.role, new.email, new.phone, new.notes, new.custom_attributes_json
        WHERE new.deleted_at IS NULL;
    END;`,
    `CREATE TRIGGER contacts_search_delete AFTER DELETE ON contacts BEGIN
        DELETE FROM contact_search WHERE contact_id = old.id;
    END;`,
];

export const DOCUMENT_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER documents_search_insert AFTER INSERT ON documents
    WHEN new.status = 'indexed' AND new.deleted_at IS NULL AND new.is_encrypted = 0 BEGIN
        INSERT INTO document_search(document_id, project_id, title, content)
        VALUES(new.id, coalesce(new.project_id, ''), new.title, new.extracted_text);
    END;`,
    `CREATE TRIGGER documents_search_update AFTER UPDATE ON documents BEGIN
        DELETE FROM document_search WHERE document_id = old.id;
        INSERT INTO document_search(document_id, project_id, title, content)
        SELECT new.id, coalesce(new.project_id, ''), new.title, new.extracted_text
        WHERE new.status = 'indexed' AND new.deleted_at IS NULL AND new.is_encrypted = 0;
    END;`,
    `CREATE TRIGGER documents_search_delete AFTER DELETE ON documents BEGIN
        DELETE FROM document_search WHERE document_id = old.id;
    END;`,
];

export const SEMANTIC_CHUNK_SEARCH_TRIGGERS: readonly string[] = [
    `CREATE TRIGGER semantic_chunk_search_insert AFTER INSERT ON semantic_chunks BEGIN
        INSERT INTO semantic_chunk_search(chunk_id, title, content) VALUES(new.id, new.title, new.content); END;`,
    `CREATE TRIGGER semantic_chunk_search_delete AFTER DELETE ON semantic_chunks BEGIN
        DELETE FROM semantic_chunk_search WHERE chunk_id = old.id;
        DELETE FROM semantic_vector_buckets WHERE chunk_id = old.id; END;`,
];
