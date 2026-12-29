import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from '../../src/main/database/schema.ts';
import { McpGatewayService } from '../../src/main/mcp/gateway.ts';
import { WorkspaceOperationsService } from '../../src/main/services/operations.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';

function createMemoryDb(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    for (const migration of MIGRATIONS) {
        db.exec(migration.sql);
    }
    db.exec(`PRAGMA user_version = ${CURRENT_SCHEMA_VERSION};`);
    return db;
}

test('McpGatewayService persists HTTP enabled state and restores it on startup', async () => {
    const db = createMemoryDb();
    const workspace = new WorkspaceService(db as never);
    const operations = new WorkspaceOperationsService(db as never);
    const first = new McpGatewayService(db as never, workspace, operations);
    try {
        await first.restoreHttpIfEnabled();
        assert.equal(first.getStatus().httpEnabled, false);

        const started = await first.startHttp(0);
        assert.equal(started.httpEnabled, true);
        assert.ok(started.httpPort && started.httpPort > 0);
        await first.dispose();

        // Simulate app restart with a fresh McpGatewayService reading the same DB.
        const second = new McpGatewayService(db as never, workspace, operations);
        try {
            await second.restoreHttpIfEnabled();
            assert.equal(second.getStatus().httpEnabled, true);
            assert.equal(second.getStatus().httpPort, started.httpPort);

            const stopped = await second.stopHttp();
            assert.equal(stopped.httpEnabled, false);
        } finally {
            await second.dispose();
        }

        // After explicit stopHttp, a subsequent restart must keep HTTP stopped.
        const third = new McpGatewayService(db as never, workspace, operations);
        try {
            await third.restoreHttpIfEnabled();
            assert.equal(third.getStatus().httpEnabled, false);
        } finally {
            await third.dispose();
        }
    } finally {
        await first.dispose();
        db.close();
    }
});
