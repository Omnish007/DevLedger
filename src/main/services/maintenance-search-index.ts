import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import type Database from 'better-sqlite3';
import type { MaintenanceJobContext } from './maintenance-shared.ts';
import {
    SEARCH_INDEX_REBUILDS,
    SEARCH_REBUILD_BATCH_SIZE,
    type SearchIndexRebuildSpec,
    type SearchIndexRow,
} from './maintenance-search-specs.ts';

function withImmediateTransaction(db: Database.Database, work: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
        work();
        db.exec('COMMIT');
    } catch (error) {
        try {
            db.exec('ROLLBACK');
        } catch {
            /* Preserve the original operation error. */
        }
        throw error;
    }
}

function rebuildTriggerNames(spec: SearchIndexRebuildSpec): [string, string, string] {
    const prefix = `${spec.sourceTable}_search_rebuild`;
    return [`${prefix}_insert`, `${prefix}_update`, `${prefix}_delete`];
}

function installSearchRebuildTriggers(
    db: Database.Database,
    spec: SearchIndexRebuildSpec,
    installed: string[],
    touchedTable: string,
): void {
    const [insertTrigger, updateTrigger, deleteTrigger] = rebuildTriggerNames(spec);
    const table = spec.sourceTable;
    db.exec(`DROP TABLE IF EXISTS temp.${touchedTable};`);
    db.exec(`CREATE TEMP TABLE ${touchedTable} (id TEXT PRIMARY KEY);`);
    const deleteOld = `DELETE FROM ${spec.name}_rebuild WHERE ${spec.idField} = old.id;`;
    const deleteNew = `DELETE FROM ${spec.name}_rebuild WHERE ${spec.idField} = new.id;`;
    const touchNew = `INSERT OR IGNORE INTO ${touchedTable}(id) VALUES (new.id);`;
    const touchOld = `INSERT OR IGNORE INTO ${touchedTable}(id) VALUES (old.id);`;
    db.exec(`CREATE TEMP TRIGGER ${insertTrigger} AFTER INSERT ON main.${table} BEGIN
    ${touchNew}
    ${deleteNew}
    ${spec.insertNewSql}
  END;`);
    installed.push(insertTrigger);
    db.exec(`CREATE TEMP TRIGGER ${updateTrigger} AFTER UPDATE ON main.${table} BEGIN
    ${touchOld}
    ${touchNew}
    ${deleteOld}
    ${deleteNew}
    ${spec.insertNewSql}
  END;`);
    installed.push(updateTrigger);
    db.exec(`CREATE TEMP TRIGGER ${deleteTrigger} AFTER DELETE ON main.${table} BEGIN
    ${touchOld}
    ${deleteOld}
  END;`);
    installed.push(deleteTrigger);
}

function dropSearchRebuildTriggers(db: Database.Database, triggerNames: string[]): void {
    for (const name of triggerNames) db.exec(`DROP TRIGGER IF EXISTS temp.${name};`);
}

function getSourceTimestampColumn(db: Database.Database, spec: SearchIndexRebuildSpec): string | null {
    if (!/^[a-z_]+$/.test(spec.sourceTable) || !/^[a-z_]+$/.test(spec.idField)) {
        throw new Error(`Invalid search index specification for ${spec.name}.`);
    }
    if (!spec.columns.includes(spec.idField) || spec.columns.some((column) => !/^[a-z_]+$/.test(column))) {
        throw new Error(`Invalid search index columns for ${spec.name}.`);
    }
    const columns = db.prepare(`PRAGMA table_info(${spec.sourceTable})`).all() as Array<{ name: string }>;
    const columnNames = new Set(columns.map((column) => column.name));
    if (!columnNames.has('id')) {
        throw new Error(`Search source table ${spec.sourceTable} is missing an id column.`);
    }
    if (columnNames.has('updated_at')) return 'updated_at';
    if (columnNames.has('indexed_at')) return 'indexed_at';
    return null;
}

function buildReplaySelectSql(selectSql: string, timestampColumn: string): string {
    const pattern = /\bid\s*>\s*\?\s*ORDER\s+BY\s+id\s+LIMIT\s+\?\s*;?\s*$/i;
    if (!pattern.test(selectSql)) {
        throw new Error(`Unsupported search rebuild query shape for replay: ${selectSql}`);
    }
    return selectSql.replace(pattern, `${timestampColumn} >= ? AND id > ? ORDER BY id LIMIT ?`);
}

function replayModifiedRows(
    db: Database.Database,
    spec: SearchIndexRebuildSpec,
    rebuildStartedAt: string,
    timestampColumn: string | null,
    deleteById: Database.Statement<unknown[]>,
    insert: Database.Statement<unknown[]>,
): void {
    if (!timestampColumn) return;
    const selectModifiedIds = db.prepare(
        `SELECT id FROM ${spec.sourceTable} WHERE ${timestampColumn} >= ? AND id > ? ORDER BY id LIMIT ?`,
    );
    const selectModifiedEligible = db.prepare(buildReplaySelectSql(spec.selectSql, timestampColumn));

    let lastModifiedId = '';
    while (true) {
        const modifiedIds = selectModifiedIds.all(
            rebuildStartedAt,
            lastModifiedId,
            SEARCH_REBUILD_BATCH_SIZE,
        ) as Array<{ id: string }>;
        if (modifiedIds.length === 0) break;
        for (const row of modifiedIds) deleteById.run(row.id);
        lastModifiedId = modifiedIds[modifiedIds.length - 1]?.id ?? lastModifiedId;
    }

    let lastEligibleId = '';
    while (true) {
        const eligibleRows = selectModifiedEligible.all(
            rebuildStartedAt,
            lastEligibleId,
            SEARCH_REBUILD_BATCH_SIZE,
        ) as SearchIndexRow[];
        if (eligibleRows.length === 0) break;
        for (const row of eligibleRows) {
            deleteById.run(row.id);
            insert.run(...spec.selectValues(row));
        }
        lastEligibleId = eligibleRows[eligibleRows.length - 1]?.id ?? lastEligibleId;
    }
}

async function rebuildSearchIndex(
    db: Database.Database,
    spec: SearchIndexRebuildSpec,
    context: MaintenanceJobContext,
    indexNumber: number,
    indexCount: number,
): Promise<void> {
    const stage = `${spec.name}_rebuild`;
    const previous = `${spec.name}_previous`;
    const touchedTable = `${spec.name}_touched_ids`;
    const triggerNames: string[] = [];
    let swapped = false;
    try {
        // An interrupted prior process may have left only its staging table behind.
        // The live index is never renamed until the replacement is complete.
        const timestampColumn = getSourceTimestampColumn(db, spec);
        db.exec(`DROP TABLE IF EXISTS main.${stage};`);
        db.exec(spec.createSql);
        if (spec.initializeSql) db.exec(spec.initializeSql);
        installSearchRebuildTriggers(db, spec, triggerNames, touchedTable);

        const selectPage = db.prepare(spec.selectSql);
        const deleteById = db.prepare(`DELETE FROM ${stage} WHERE ${spec.idField} = ?`);
        const isTouched = db.prepare(`SELECT 1 FROM temp.${touchedTable} WHERE id = ? LIMIT 1`);
        const insert = db.prepare(
            `INSERT INTO ${stage}(${spec.columns.join(', ')}) VALUES (${spec.columns.map(() => '?').join(', ')})`,
        );
        const rebuildStartedAt = new Date(Date.now() - 2_000).toISOString();
        let lastId = '';
        let scanned = 0;

        while (true) {
            context.signal.throwIfAborted();
            const rows = selectPage.all(lastId, SEARCH_REBUILD_BATCH_SIZE) as SearchIndexRow[];
            if (rows.length === 0) break;

            // Only delete before insert when a live-write TEMP trigger actually mirrored this row,
            // avoiding an O(N^2) UNINDEXED scan over the growing staging FTS5 table.
            withImmediateTransaction(db, () => {
                for (const row of rows) {
                    if (isTouched.get(row.id)) deleteById.run(row.id);
                    insert.run(...spec.selectValues(row));
                }
            });

            lastId = rows[rows.length - 1]?.id ?? lastId;
            scanned += rows.length;
            // Stage-level progress avoids an up-front full-table COUNT scan; scanned is
            // an exact live count and the percentage advances when an index is swapped.
            const percent = Math.min(99, Math.round(((indexNumber - 1) / indexCount) * 100));
            context.progress({
                phase: 'rebuilding-search',
                current: spec.name,
                completed: indexNumber - 1,
                total: indexCount,
                scanned,
                percent,
            });
            // Let IPC, cancellation polling, timers and window rendering proceed between
            // bounded SQLite write batches instead of monopolizing the Electron main loop.
            await yieldToEventLoop();
        }

        context.signal.throwIfAborted();
        withImmediateTransaction(db, () => {
            dropSearchRebuildTriggers(db, triggerNames);
            // Replay changes since rebuildStartedAt so cross-connection writes (e.g.
            // document-worker.ts) that do not fire TEMP triggers are never lost.
            replayModifiedRows(db, spec, rebuildStartedAt, timestampColumn, deleteById, insert);
            // SQLite rewrites source-trigger SQL when an FTS table is renamed. Drop the
            // existing hooks inside this transaction, swap tables, then recreate them
            // against the stable public FTS table name. No app write can interleave.
            for (const triggerSql of spec.sourceTriggers) {
                const triggerName = triggerSql.match(/^CREATE TRIGGER ([^ ]+)/)?.[1];
                if (triggerName) db.exec(`DROP TRIGGER IF EXISTS main.${triggerName};`);
            }
            db.exec(`ALTER TABLE main.${spec.name} RENAME TO ${previous};`);
            db.exec(`ALTER TABLE main.${stage} RENAME TO ${spec.name};`);
            db.exec(`DROP TABLE main.${previous};`);
            for (const triggerSql of spec.sourceTriggers) db.exec(triggerSql);
        });
        swapped = true;
        context.progress({
            phase: 'rebuilding-search',
            current: spec.name,
            completed: indexNumber,
            total: indexCount,
            scanned,
            percent: Math.round((indexNumber / indexCount) * 100),
        });
    } finally {
        // On failure/cancellation the old live index remains untouched. A staging
        // table is disposable and is cleaned on this run or before the next rebuild.
        dropSearchRebuildTriggers(db, triggerNames);
        db.exec(`DROP TABLE IF EXISTS temp.${touchedTable};`);
        if (!swapped) db.exec(`DROP TABLE IF EXISTS main.${stage};`);
    }
}

export async function rebuildLocalSearchIndexes(
    db: Database.Database,
    context: MaintenanceJobContext,
): Promise<{ indexesRebuilt: number }> {
    let completed = 0;
    for (const spec of SEARCH_INDEX_REBUILDS) {
        context.signal.throwIfAborted();
        await rebuildSearchIndex(db, spec, context, completed + 1, SEARCH_INDEX_REBUILDS.length);
        completed += 1;
        await yieldToEventLoop();
    }
    return { indexesRebuilt: completed };
}
