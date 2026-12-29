import type Database from 'better-sqlite3';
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
} from './fts-schema.ts';

interface DerivedFtsSpec {
    name: string;
    createSql: string;
    initializeSql: string;
    repopulateSql: string;
    triggers: readonly string[];
}

const DERIVED_FTS_SPECS: Readonly<Record<string, DerivedFtsSpec>> = {
    note_search: {
        name: 'note_search',
        createSql: buildNoteSearchCreateSql('note_search'),
        initializeSql: SECURE_DELETE_SQL('note_search'),
        repopulateSql: `INSERT INTO note_search(note_id, project_id, title, search_terms, key_facts, summary, folder_path, tags, search_body, search_identifiers)
            SELECT n.id, coalesce(n.project_id, ''), n.title,
                coalesce(n.ai_search_terms_json, ''), coalesce(n.ai_key_facts_json, ''), coalesce(n.ai_summary, ''),
                ${NOTE_FOLDER_PATH_SQL('n.folder_id')}, ${NOTE_TAGS_SQL('n.id')},
                ${NOTE_SEARCH_BODY_EXPR('n')}, coalesce(n.search_identifiers, '')
            FROM notes n WHERE n.locked = 0 AND n.deleted_at IS NULL;`,
        triggers: NOTE_SEARCH_TRIGGERS,
    },
    note_search_trigram: {
        name: 'note_search_trigram',
        createSql: buildNoteTrigramCreateSql('note_search_trigram'),
        initializeSql: SECURE_DELETE_SQL('note_search_trigram'),
        repopulateSql: `INSERT INTO note_search_trigram(note_id, project_id, title, search_body)
            SELECT n.id, coalesce(n.project_id, ''), n.title, ${NOTE_SEARCH_BODY_EXPR('n')}
            FROM notes n WHERE n.locked = 0 AND n.deleted_at IS NULL;`,
        triggers: NOTE_SEARCH_TRIGGERS,
    },
    task_search: {
        name: 'task_search',
        createSql: buildTaskSearchCreateSql('task_search'),
        initializeSql: SECURE_DELETE_SQL('task_search'),
        repopulateSql: `INSERT INTO task_search(task_id, project_id, title, description, blockers)
            SELECT id, coalesce(project_id, ''), title, description, ${TASK_BLOCKERS_SQL('id')}
            FROM tasks WHERE deleted_at IS NULL;`,
        triggers: TASK_SEARCH_TRIGGERS,
    },
    project_search: {
        name: 'project_search',
        createSql: buildProjectSearchCreateSql('project_search'),
        initializeSql: SECURE_DELETE_SQL('project_search'),
        repopulateSql: `INSERT INTO project_search(project_id, name, aliases, description)
            SELECT id, name, coalesce(slug, '') || ' ' || coalesce(aliases_json, ''), description
            FROM projects WHERE deleted_at IS NULL;`,
        triggers: PROJECT_SEARCH_TRIGGERS,
    },
    contact_search: {
        name: 'contact_search',
        createSql: buildContactSearchCreateSql('contact_search'),
        initializeSql: SECURE_DELETE_SQL('contact_search'),
        repopulateSql: `INSERT INTO contact_search(contact_id, name, company, role, email, phone, notes, custom_attributes)
            SELECT id, name, company, role, email, phone, notes, custom_attributes_json
            FROM contacts WHERE deleted_at IS NULL;`,
        triggers: CONTACT_SEARCH_TRIGGERS,
    },
    document_search: {
        name: 'document_search',
        createSql: buildDocumentSearchCreateSql('document_search'),
        initializeSql: SECURE_DELETE_SQL('document_search'),
        repopulateSql: `INSERT INTO document_search(document_id, project_id, title, content)
            SELECT id, coalesce(project_id, ''), title, extracted_text
            FROM documents WHERE status = 'indexed' AND deleted_at IS NULL AND is_encrypted = 0;`,
        triggers: DOCUMENT_SEARCH_TRIGGERS,
    },
    semantic_chunk_search: {
        name: 'semantic_chunk_search',
        createSql: buildSemanticChunkSearchCreateSql('semantic_chunk_search'),
        initializeSql: SECURE_DELETE_SQL('semantic_chunk_search'),
        repopulateSql: `INSERT INTO semantic_chunk_search(chunk_id, title, content)
            SELECT id, title, content FROM semantic_chunks;`,
        triggers: SEMANTIC_CHUNK_SEARCH_TRIGGERS,
    },
};

// Matches SQLite FTS5 xIntegrity error strings strictly against allowlisted derived tables.
const FTS5_TABLE_ERROR_RE =
    /^(?:[a-z_]+:\s+)?fts5:\s*(?:checksum mismatch|corruption\b|corrupt structure record)\b.*\btable\s+"([a-z_]+)"$/i;
const FTS5_FORMAT_ERROR_RE = /^([a-z_]+):\s+invalid fts5 file format\b/i;

function extractTriggerName(triggerSql: string): string | null {
    return /^CREATE TRIGGER ([a-z_]+)/i.exec(triggerSql)?.[1] ?? null;
}

/**
 * Returns the deduplicated list of corrupted derived FTS5 table names if and only if
 * EVERY reported `PRAGMA quick_check` message is an FTS5 integrity error on a known
 * rebuildable search index. Returns `null` if any non-FTS5 or unknown error is present.
 */
export function extractCorruptedFtsTables(messages: readonly string[]): string[] | null {
    if (messages.length === 0) return null;
    const found = new Set<string>();
    for (const raw of messages) {
        const message = raw.trim();
        if (!message) return null;
        const tableMatch = FTS5_TABLE_ERROR_RE.exec(message) ?? FTS5_FORMAT_ERROR_RE.exec(message);
        const tableName = tableMatch?.[1];
        if (!tableName || !Object.prototype.hasOwnProperty.call(DERIVED_FTS_SPECS, tableName)) {
            return null;
        }
        found.add(tableName);
    }
    return found.size > 0 ? [...found] : null;
}

function readQuickCheckMessages(db: Database.Database): string[] {
    const rows = db.pragma('quick_check') as Array<Record<string, unknown>>;
    return rows.map((row) => String(Object.values(row)[0] ?? ''));
}

/**
 * Atomically drops, recreates, and repopulates any corrupted derived FTS5 virtual table(s)
 * reported by `PRAGMA quick_check`, leaving authoritative tables and foreign keys untouched.
 * Only repairs when zero foreign-key violations exist and 100% of errors are FTS5-only.
 */
export function repairCorruptedFtsIndexes(db: Database.Database): string[] {
    const messages = readQuickCheckMessages(db);
    if (messages.length === 1 && messages[0] === 'ok') return [];
    const foreignKeys = db.pragma('foreign_key_check') as Array<Record<string, unknown>>;
    if (foreignKeys.length > 0) return [];

    const targets = extractCorruptedFtsTables(messages);
    if (!targets) return [];

    const repairTx = db.transaction(() => {
        const triggerSqlSet = new Set<string>();
        for (const name of targets) {
            const spec = DERIVED_FTS_SPECS[name]!;
            for (const sql of spec.triggers) triggerSqlSet.add(sql);
        }
        for (const sql of triggerSqlSet) {
            const triggerName = extractTriggerName(sql);
            if (triggerName) db.exec(`DROP TRIGGER IF EXISTS main.${triggerName};`);
        }
        for (const name of targets) {
            const spec = DERIVED_FTS_SPECS[name]!;
            db.exec(`DROP TABLE IF EXISTS main.${spec.name};`);
            db.exec(spec.createSql);
            db.exec(spec.initializeSql);
            db.exec(spec.repopulateSql);
        }
        for (const sql of triggerSqlSet) {
            db.exec(sql);
        }
    });
    repairTx.immediate();
    return targets;
}
