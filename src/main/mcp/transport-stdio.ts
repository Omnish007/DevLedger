import { createInterface } from 'node:readline';
import { openDatabase } from '../database/connection.ts';
import { WorkspaceService } from '../services/workspace.ts';
import { WorkspaceOperationsService } from '../services/operations.ts';
import { McpPolicyService } from './policy.ts';
import { handleMcpJsonRpc, type JsonRpcRequest } from './protocol.ts';

/**
 * Zero-port local `stdio` MCP server entrypoint for Claude Code, Cursor, Codex, Antigravity, Gemini CLI.
 * Env: DEVLEDGER_DB_PATH, DEVLEDGER_MCP_TOKEN.
 */
export function startStdioMcpServer(dbPath: string, rawToken: string): void {
    const db = openDatabase(dbPath);
    const policy = new McpPolicyService(db);
    policy.pruneExpired();
    const client = policy.authenticateToken(rawToken);
    if (!client) {
        process.stderr.write('DevLedger MCP error: invalid or disabled DEVLEDGER_MCP_TOKEN.\n');
        db.close();
        process.exit(1);
    }
    const deps = {
        db,
        workspace: new WorkspaceService(db),
        operations: new WorkspaceOperationsService(db),
        policy,
    };
    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    rl.on('line', (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
            const req = JSON.parse(trimmed) as JsonRpcRequest;
            const res = handleMcpJsonRpc(deps, client, req);
            if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
        } catch {
            process.stdout.write(
                `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`,
            );
        }
    });
    rl.on('close', () => {
        if (db.open) db.close();
    });
}
