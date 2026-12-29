import {
    buildContactSearchCreateSql,
    buildDocumentSearchCreateSql,
    buildNoteSearchCreateSql,
    buildNoteTrigramCreateSql,
    buildProjectSearchCreateSql,
    buildSemanticChunkSearchCreateSql,
    buildTaskSearchCreateSql,
    CONTACT_SEARCH_TRIGGERS,
    DOCUMENT_SEARCH_TRIGGERS,
    NOTE_FOLDER_PATH_SQL,
    NOTE_SEARCH_BODY_EXPR,
    NOTE_SEARCH_TRIGGERS,
    NOTE_TAGS_SQL,
    PROJECT_SEARCH_TRIGGERS,
    SECURE_DELETE_SQL,
    SEMANTIC_CHUNK_SEARCH_TRIGGERS,
    TASK_BLOCKERS_SQL,
    TASK_SEARCH_TRIGGERS,
} from '../database/fts-schema.ts';

export const SEARCH_REBUILD_BATCH_SIZE = 200;

export type SearchIndexRow = Record<string, string | null> & { id: string };

export interface SearchIndexRebuildSpec {
    name: string;
    sourceTable: string;
    idField: string;
    columns: string[];
    createSql: string;
    initializeSql?: string;
    selectSql: string;
    selectValues(row: SearchIndexRow): unknown[];
    insertNewSql: string;
    sourceTriggers: string[];
}

export const SEARCH_INDEX_REBUILDS: SearchIndexRebuildSpec[] = [
    {
        name: 'note_search',
        sourceTable: 'notes',
        idField: 'note_id',
        columns: [
            'note_id',
            'project_id',
            'title',
            'search_terms',
            'key_facts',
            'summary',
            'folder_path',
            'tags',
            'search_body',
            'search_identifiers',
        ],
        createSql: buildNoteSearchCreateSql('note_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('note_search_rebuild'),
        selectSql: `SELECT notes.id, coalesce(notes.project_id, '') AS project_id, notes.title,
            coalesce(notes.ai_search_terms_json, '') AS search_terms,
            coalesce(notes.ai_key_facts_json, '') AS key_facts,
            coalesce(notes.ai_summary, '') AS summary,
            ${NOTE_FOLDER_PATH_SQL('notes.folder_id')} AS folder_path,
            ${NOTE_TAGS_SQL('notes.id')} AS tags,
            ${NOTE_SEARCH_BODY_EXPR('notes')} AS search_body,
            coalesce(notes.search_identifiers, '') AS search_identifiers
            FROM notes WHERE locked = 0 AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [
            row.id,
            row['project_id'],
            row['title'],
            row['search_terms'],
            row['key_facts'],
            row['summary'],
            row['folder_path'],
            row['tags'],
            row['search_body'],
            row['search_identifiers'],
        ],
        insertNewSql: `INSERT INTO note_search_rebuild(note_id, project_id, title, search_terms, key_facts, summary, folder_path, tags, search_body, search_identifiers)
            SELECT new.id, coalesce(new.project_id, ''), new.title,
                coalesce(new.ai_search_terms_json, ''), coalesce(new.ai_key_facts_json, ''), coalesce(new.ai_summary, ''),
                ${NOTE_FOLDER_PATH_SQL('new.folder_id')}, ${NOTE_TAGS_SQL('new.id')},
                ${NOTE_SEARCH_BODY_EXPR('new')}, coalesce(new.search_identifiers, '')
            WHERE new.locked = 0 AND new.deleted_at IS NULL;`,
        sourceTriggers: [...NOTE_SEARCH_TRIGGERS],
    },
    {
        name: 'note_search_trigram',
        sourceTable: 'notes',
        idField: 'note_id',
        columns: ['note_id', 'project_id', 'title', 'search_body'],
        createSql: buildNoteTrigramCreateSql('note_search_trigram_rebuild'),
        initializeSql: SECURE_DELETE_SQL('note_search_trigram_rebuild'),
        selectSql: `SELECT notes.id, coalesce(notes.project_id, '') AS project_id, notes.title,
            ${NOTE_SEARCH_BODY_EXPR('notes')} AS search_body
            FROM notes WHERE locked = 0 AND deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [row.id, row['project_id'], row['title'], row['search_body']],
        insertNewSql: `INSERT INTO note_search_trigram_rebuild(note_id, project_id, title, search_body)
            SELECT new.id, coalesce(new.project_id, ''), new.title, ${NOTE_SEARCH_BODY_EXPR('new')}
            WHERE new.locked = 0 AND new.deleted_at IS NULL;`,
        // Recreate note triggers around the trigram table swap too so SQLite never rewrites them to `_previous`.
        sourceTriggers: [...NOTE_SEARCH_TRIGGERS],
    },
    {
        name: 'task_search',
        sourceTable: 'tasks',
        idField: 'task_id',
        columns: ['task_id', 'project_id', 'title', 'description', 'blockers'],
        createSql: buildTaskSearchCreateSql('task_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('task_search_rebuild'),
        selectSql: `SELECT id, project_id, title, description, ${TASK_BLOCKERS_SQL('id')} AS blockers
            FROM tasks WHERE deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [row.id, row['project_id'], row['title'], row['description'], row['blockers']],
        insertNewSql: `INSERT INTO task_search_rebuild(task_id, project_id, title, description, blockers)
            SELECT new.id, new.project_id, new.title, new.description, ${TASK_BLOCKERS_SQL('new.id')}
            WHERE new.deleted_at IS NULL;`,
        sourceTriggers: [...TASK_SEARCH_TRIGGERS],
    },
    {
        name: 'project_search',
        sourceTable: 'projects',
        idField: 'project_id',
        columns: ['project_id', 'name', 'aliases', 'description'],
        createSql: buildProjectSearchCreateSql('project_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('project_search_rebuild'),
        selectSql: `SELECT id, name, coalesce(slug, '') || ' ' || coalesce(aliases_json, '') AS aliases, description
            FROM projects WHERE deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [row.id, row['name'], row['aliases'], row['description']],
        insertNewSql: `INSERT INTO project_search_rebuild(project_id, name, aliases, description)
            SELECT new.id, new.name, coalesce(new.slug, '') || ' ' || coalesce(new.aliases_json, ''), new.description
            WHERE new.deleted_at IS NULL;`,
        sourceTriggers: [...PROJECT_SEARCH_TRIGGERS],
    },
    {
        name: 'contact_search',
        sourceTable: 'contacts',
        idField: 'contact_id',
        columns: ['contact_id', 'name', 'company', 'role', 'email', 'phone', 'notes', 'custom_attributes'],
        createSql: buildContactSearchCreateSql('contact_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('contact_search_rebuild'),
        selectSql: `SELECT id, name, company, role, email, phone, notes, custom_attributes_json AS custom_attributes
            FROM contacts WHERE deleted_at IS NULL AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [
            row.id,
            row['name'],
            row['company'],
            row['role'],
            row['email'],
            row['phone'],
            row['notes'],
            row['custom_attributes'],
        ],
        insertNewSql: `INSERT INTO contact_search_rebuild(contact_id, name, company, role, email, phone, notes, custom_attributes)
            SELECT new.id, new.name, new.company, new.role, new.email, new.phone, new.notes, new.custom_attributes_json
            WHERE new.deleted_at IS NULL;`,
        sourceTriggers: [...CONTACT_SEARCH_TRIGGERS],
    },
    {
        name: 'document_search',
        sourceTable: 'documents',
        idField: 'document_id',
        columns: ['document_id', 'project_id', 'title', 'content'],
        createSql: buildDocumentSearchCreateSql('document_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('document_search_rebuild'),
        selectSql: `SELECT id, coalesce(project_id, '') AS project_id, title, extracted_text AS content
            FROM documents WHERE status = 'indexed' AND deleted_at IS NULL AND is_encrypted = 0 AND id > ? ORDER BY id LIMIT ?`,
        selectValues: (row) => [row.id, row['project_id'], row['title'], row['content']],
        insertNewSql: `INSERT INTO document_search_rebuild(document_id, project_id, title, content)
            SELECT new.id, coalesce(new.project_id, ''), new.title, new.extracted_text
            WHERE new.status = 'indexed' AND new.deleted_at IS NULL AND new.is_encrypted = 0;`,
        sourceTriggers: [...DOCUMENT_SEARCH_TRIGGERS],
    },
    {
        name: 'semantic_chunk_search',
        sourceTable: 'semantic_chunks',
        idField: 'chunk_id',
        columns: ['chunk_id', 'title', 'content'],
        createSql: buildSemanticChunkSearchCreateSql('semantic_chunk_search_rebuild'),
        initializeSql: SECURE_DELETE_SQL('semantic_chunk_search_rebuild'),
        selectSql: 'SELECT id, title, content FROM semantic_chunks WHERE id > ? ORDER BY id LIMIT ?',
        selectValues: (row) => [row.id, row['title'], row['content']],
        insertNewSql: `INSERT INTO semantic_chunk_search_rebuild(chunk_id, title, content)
            VALUES(new.id, new.title, new.content);`,
        sourceTriggers: [...SEMANTIC_CHUNK_SEARCH_TRIGGERS],
    },
];
