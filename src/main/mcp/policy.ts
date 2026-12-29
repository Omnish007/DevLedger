import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
    McpAutonomyMode,
    McpClientCreateInput,
    McpClientCreateResult,
    McpClientRecord,
    McpPendingApprovalRecord,
    McpPermissionPreset,
    McpScope,
    McpSecretMode,
    McpToolProfile,
    McpTransport,
} from '../../shared/contracts.js';
import { readAppSettingJson, writeAppSetting } from '../services/app-settings-store.ts';
import { nowIso } from '../services/workspace/base.ts';

export const PRESET_SCOPES: Record<Exclude<McpPermissionPreset, 'custom'>, McpScope[]> = {
    read_only: ['devledger:read'],
    assistant: ['devledger:read', 'devledger:write'],
    full_access: ['devledger:read', 'devledger:write', 'devledger:delete'],
};

const MAX_WRITES_PER_MINUTE = 60;
const MAX_BULK_ITEMS = 25;
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export function hashMcpToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateMcpToken(): string {
    return `dl_mcp_${randomBytes(24).toString('base64url')}`;
}

function mapClient(row: Record<string, unknown>): McpClientRecord {
    const parseJson = <T>(raw: unknown, fallback: T): T => {
        try {
            return JSON.parse(String(raw ?? '')) as T;
        } catch {
            return fallback;
        }
    };
    return {
        id: String(row['id']),
        name: String(row['name']),
        transport: row['transport'] as McpTransport,
        scopes: parseJson<McpScope[]>(row['scopes_json'], ['devledger:read']),
        projectIds: row['project_ids_json'] ? parseJson<string[]>(row['project_ids_json'], []) : null,
        secretMode: row['secret_mode'] as McpSecretMode,
        autonomyMode: row['autonomy_mode'] as McpAutonomyMode,
        toolProfile: row['tool_profile'] as McpToolProfile,
        enabled: Boolean(row['enabled']),
        lastUsedAt: row['last_used_at'] ? String(row['last_used_at']) : null,
        createdAt: String(row['created_at']),
    };
}

export class McpPolicyService {
    private readonly db: Database.Database;
    private readonly writeBuckets = new Map<string, number[]>();
    private readonly selectClientByHashStmt: Database.Statement<[string]>;
    private readonly touchClientUsedStmt: Database.Statement<[string, string]>;

    constructor(db: Database.Database) {
        this.db = db;
        this.selectClientByHashStmt = db.prepare(
            'SELECT * FROM mcp_clients WHERE token_hash = ? AND enabled = 1',
        );
        this.touchClientUsedStmt = db.prepare('UPDATE mcp_clients SET last_used_at = ? WHERE id = ?');
    }

    isPaused(): boolean {
        return readAppSettingJson<boolean>(this.db, 'mcp.paused') === true;
    }

    setPaused(paused: boolean): void {
        writeAppSetting(this.db, 'mcp.paused', paused, nowIso());
    }

    listClients(): McpClientRecord[] {
        const rows = this.db.prepare('SELECT * FROM mcp_clients ORDER BY created_at DESC').all() as Array<
            Record<string, unknown>
        >;
        return rows.map(mapClient);
    }

    createClient(input: McpClientCreateInput): McpClientCreateResult {
        const name = input.name.trim();
        if (!name || name.length > 80) throw new Error('MCP client name must be 1–80 characters.');
        const preset = input.preset ?? 'assistant';
        const scopes =
            preset === 'custom' ? [...new Set(input.scopes ?? ['devledger:read'])] : PRESET_SCOPES[preset];
        if (!scopes.includes('devledger:read')) scopes.unshift('devledger:read');
        const id = randomUUID();
        const token = generateMcpToken();
        const now = nowIso();
        const projectIdsJson =
            input.projectIds && input.projectIds.length > 0
                ? JSON.stringify([...new Set(input.projectIds)])
                : null;
        this.db
            .prepare(
                `INSERT INTO mcp_clients
                 (id, name, transport, scopes_json, project_ids_json, secret_mode, autonomy_mode, tool_profile, token_hash, enabled, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
            )
            .run(
                id,
                name,
                input.transport,
                JSON.stringify(scopes),
                projectIdsJson,
                input.secretMode ?? 'none',
                input.autonomyMode ?? 'smart_auto',
                input.toolProfile ?? 'compact',
                hashMcpToken(token),
                now,
            );
        const row = this.db.prepare('SELECT * FROM mcp_clients WHERE id = ?').get(id) as Record<
            string,
            unknown
        >;
        return { client: mapClient(row), token };
    }

    updateClient(
        id: string,
        patch: {
            enabled?: boolean | undefined;
            scopes?: McpScope[] | undefined;
            projectIds?: string[] | null | undefined;
            secretMode?: McpSecretMode | undefined;
            autonomyMode?: McpAutonomyMode | undefined;
            toolProfile?: McpToolProfile | undefined;
        },
    ): McpClientRecord {
        const row = this.db.prepare('SELECT * FROM mcp_clients WHERE id = ?').get(id) as
            Record<string, unknown> | undefined;
        if (!row) throw new Error('MCP client not found.');
        const current = mapClient(row);
        const nextScopes = patch.scopes
            ? [...new Set(['devledger:read' as McpScope, ...patch.scopes])]
            : current.scopes;
        const nextProjects = patch.projectIds === undefined ? current.projectIds : patch.projectIds;
        this.db
            .prepare(
                `UPDATE mcp_clients
                 SET enabled = ?, scopes_json = ?, project_ids_json = ?, secret_mode = ?, autonomy_mode = ?, tool_profile = ?
                 WHERE id = ?`,
            )
            .run(
                patch.enabled === undefined ? (current.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
                JSON.stringify(nextScopes),
                nextProjects && nextProjects.length ? JSON.stringify(nextProjects) : null,
                patch.secretMode ?? current.secretMode,
                patch.autonomyMode ?? current.autonomyMode,
                patch.toolProfile ?? current.toolProfile,
                id,
            );
        const updated = this.db.prepare('SELECT * FROM mcp_clients WHERE id = ?').get(id) as Record<
            string,
            unknown
        >;
        return mapClient(updated);
    }

    revokeClient(id: string): void {
        this.db.prepare('DELETE FROM mcp_clients WHERE id = ?').run(id);
        this.writeBuckets.delete(id);
    }

    authenticateToken(rawToken: string): McpClientRecord | null {
        if (!rawToken || !rawToken.startsWith('dl_mcp_')) return null;
        const expectedHash = hashMcpToken(rawToken);
        const row = this.selectClientByHashStmt.get(expectedHash) as Record<string, unknown> | undefined;
        if (!row) return null;
        const actualBuf = Buffer.from(String(row['token_hash']), 'hex');
        const expectedBuf = Buffer.from(expectedHash, 'hex');
        if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
            return null;
        }
        const nowMs = Date.now();
        const prevUsedMs = row['last_used_at'] ? Date.parse(String(row['last_used_at'])) : 0;
        if (!prevUsedMs || nowMs - prevUsedMs >= 30_000) {
            this.touchClientUsedStmt.run(new Date(nowMs).toISOString(), String(row['id']));
        }
        return mapClient(row);
    }

    assertAllowed(client: McpClientRecord, scope: McpScope, projectId?: string | null): void {
        if (this.isPaused()) throw new Error('MCP gateway is currently paused by the user.');
        if (!client.enabled) throw new Error('MCP client has been disabled.');
        if (!client.scopes.includes(scope)) {
            throw new Error(`Permission denied: client “${client.name}” lacks scope “${scope}”.`);
        }
        if (projectId) {
            if (client.projectIds && !client.projectIds.includes(projectId)) {
                throw new Error(`Permission denied: client “${client.name}” is not scoped to this project.`);
            }
            if (client.transport === 'http') {
                const proj = this.db
                    .prepare('SELECT cloud_mcp_allowed FROM projects WHERE id = ? AND deleted_at IS NULL')
                    .get(projectId) as { cloud_mcp_allowed: number } | undefined;
                if (proj && !proj.cloud_mcp_allowed) {
                    throw new Error('Blocked by NDA policy: this project disallows remote cloud MCP access.');
                }
            }
        }
    }

    assertWriteRateLimit(clientId: string): void {
        const now = Date.now();
        const cutoff = now - 60_000;
        const timestamps = (this.writeBuckets.get(clientId) ?? []).filter((ts) => ts >= cutoff);
        if (timestamps.length >= MAX_WRITES_PER_MINUTE) {
            throw new Error(
                `Rate limit exceeded (${MAX_WRITES_PER_MINUTE} writes/min). Pause and retry shortly.`,
            );
        }
        timestamps.push(now);
        this.writeBuckets.set(clientId, timestamps);
    }

    assertBulkCap(count: number): void {
        if (count > MAX_BULK_ITEMS) {
            throw new Error(
                `Blast-radius cap exceeded (${count} items > ${MAX_BULK_ITEMS}). Batch smaller calls or ask the user to confirm.`,
            );
        }
    }

    getIdempotentResponse(clientId: string, key: string): unknown | undefined {
        const row = this.db
            .prepare(
                'SELECT response_json FROM mcp_idempotency_keys WHERE client_id = ? AND idempotency_key = ? AND expires_at > ?',
            )
            .get(clientId, key, nowIso()) as { response_json: string } | undefined;
        if (!row) return undefined;
        try {
            return JSON.parse(row.response_json) as unknown;
        } catch {
            return undefined;
        }
    }

    storeIdempotentResponse(clientId: string, key: string, response: unknown): void {
        const now = new Date();
        const expires = new Date(now.getTime() + IDEMPOTENCY_TTL_MS).toISOString();
        this.db
            .prepare(
                `INSERT INTO mcp_idempotency_keys (client_id, idempotency_key, response_json, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?)
                 ON CONFLICT(client_id, idempotency_key) DO UPDATE SET response_json = excluded.response_json, expires_at = excluded.expires_at`,
            )
            .run(clientId, key, JSON.stringify(response), expires, now.toISOString());
    }

    pruneExpired(): void {
        this.db.prepare('DELETE FROM mcp_idempotency_keys WHERE expires_at <= ?').run(nowIso());
    }

    createApprovalRequest(
        clientId: string,
        toolName: string,
        actionSummary: string,
        payload: Record<string, unknown>,
    ): McpPendingApprovalRecord {
        const id = randomUUID();
        const now = nowIso();
        this.db
            .prepare(
                `INSERT INTO mcp_pending_approvals (id, client_id, tool_name, action_summary, payload_json, status, created_at)
                 VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
            )
            .run(id, clientId, toolName, actionSummary, JSON.stringify(payload), now);
        const clientRow = this.db.prepare('SELECT name FROM mcp_clients WHERE id = ?').get(clientId) as
            { name: string } | undefined;
        return {
            id,
            clientId,
            clientName: clientRow?.name ?? 'MCP client',
            toolName,
            actionSummary,
            payloadPreview: JSON.stringify(payload).slice(0, 400),
            status: 'pending',
            createdAt: now,
            resolvedAt: null,
        };
    }

    findActiveApprovalForSecret(
        clientId: string,
        secretBlockId: string,
    ): { id: string; status: 'pending' | 'approved' } | null {
        const rows = this.db
            .prepare(
                `SELECT id, status, payload_json FROM mcp_pending_approvals
                 WHERE client_id = ? AND tool_name = 'secrets_meta:request_reveal'
                   AND status IN ('pending', 'approved')
                 ORDER BY created_at DESC LIMIT 50`,
            )
            .all(clientId) as Array<{ id: string; status: 'pending' | 'approved'; payload_json: string }>;
        for (const row of rows) {
            try {
                const payload = JSON.parse(row.payload_json) as { secretBlockId?: unknown };
                if (payload.secretBlockId === secretBlockId) {
                    return { id: row.id, status: row.status };
                }
            } catch {
                /* Skip malformed approval payload. */
            }
        }
        return null;
    }

    private mapApprovalRow(row: Record<string, unknown>): McpPendingApprovalRecord {
        const toolName = String(row['tool_name']);
        const actionSummary = String(row['action_summary']);
        const rawPayload = String(row['payload_json'] ?? '{}');
        let payload: Record<string, unknown> = {};
        try {
            payload = JSON.parse(rawPayload) as Record<string, unknown>;
        } catch {
            payload = {};
        }

        let actionLabel: string | undefined;
        let targetLabel: string | undefined;
        let noteTitle: string | undefined;
        let projectName: string | undefined;
        let reason: string | undefined =
            typeof payload['reason'] === 'string' && payload['reason'].trim()
                ? payload['reason'].trim()
                : undefined;

        if (toolName === 'secrets_meta:request_reveal') {
            const secretId = typeof payload['secretBlockId'] === 'string' ? payload['secretBlockId'] : '';
            if (!reason) {
                const colonIdx = actionSummary.indexOf('): ');
                const fallbackIdx = colonIdx === -1 ? actionSummary.indexOf(': ') : colonIdx + 1;
                if (fallbackIdx !== -1) {
                    const extracted = actionSummary.slice(fallbackIdx + 2).trim();
                    if (extracted && extracted !== 'requested by LLM') reason = extracted;
                }
            }
            const meta = secretId
                ? (this.db
                      .prepare(
                          `SELECT s.label, s.kind, n.title AS note_title, n.locked AS note_locked, p.name AS project_name
                           FROM note_secret_blocks s
                           JOIN notes n ON n.id = s.note_id
                           LEFT JOIN projects p ON p.id = n.project_id
                           WHERE s.id = ?`,
                      )
                      .get(secretId) as
                      | {
                            label: string;
                            kind: string;
                            note_title: string;
                            note_locked: number;
                            project_name: string | null;
                        }
                      | undefined)
                : undefined;
            if (meta) {
                actionLabel =
                    meta.kind === 'env'
                        ? 'Share redacted .env variable names (no values)'
                        : 'Secret block access request';
                targetLabel = `${meta.label} (${meta.kind})`;
                noteTitle = meta.note_locked ? 'Locked note' : meta.note_title || 'Untitled note';
                projectName = meta.project_name ?? undefined;
            } else {
                actionLabel = 'Share redacted .env variable names (no values)';
                if (secretId) targetLabel = `Secret block ${secretId.slice(0, 8)}…`;
            }
        } else if (toolName === 'trash:purge') {
            actionLabel = 'Permanently delete from Trash';
            const entityType = typeof payload['entityType'] === 'string' ? payload['entityType'] : '';
            const entityId = typeof payload['entityId'] === 'string' ? payload['entityId'] : '';
            if (entityType && entityId) {
                const tableMap: Record<
                    string,
                    { table: string; col: string; hasProject: boolean; hasLocked: boolean }
                > = {
                    note: { table: 'notes', col: 'title', hasProject: true, hasLocked: true },
                    task: { table: 'tasks', col: 'title', hasProject: true, hasLocked: false },
                    document: { table: 'documents', col: 'title', hasProject: true, hasLocked: false },
                    project: { table: 'projects', col: 'name', hasProject: false, hasLocked: false },
                    contact: { table: 'contacts', col: 'name', hasProject: false, hasLocked: false },
                };
                const spec = tableMap[entityType];
                if (spec) {
                    const select = spec.hasProject
                        ? `SELECT e.${spec.col} AS label, ${spec.hasLocked ? 'e.locked' : '0'} AS locked, p.name AS project_name
                           FROM ${spec.table} e LEFT JOIN projects p ON p.id = e.project_id WHERE e.id = ?`
                        : `SELECT ${spec.col} AS label, 0 AS locked, NULL AS project_name FROM ${spec.table} WHERE id = ?`;
                    const rec = this.db.prepare(select).get(entityId) as
                        { label: string; locked: number; project_name: string | null } | undefined;
                    if (rec) {
                        const title = rec.locked ? 'Locked note' : rec.label || `Untitled ${entityType}`;
                        targetLabel = `${entityType}: ${title}`;
                        if (entityType === 'note') noteTitle = title;
                        projectName = rec.project_name ?? undefined;
                    } else {
                        targetLabel = `${entityType} (${entityId.slice(0, 8)}…)`;
                    }
                }
            }
        } else if (toolName === 'trash:empty') {
            actionLabel = 'Permanently empty Trash';
            targetLabel = 'All trashed items';
        }

        return {
            id: String(row['id']),
            clientId: String(row['client_id']),
            clientName: String(row['client_name'] ?? 'MCP client'),
            toolName,
            actionSummary,
            actionLabel,
            targetLabel,
            noteTitle,
            projectName,
            reason,
            payloadPreview: rawPayload.slice(0, 400),
            status: row['status'] as McpPendingApprovalRecord['status'],
            createdAt: String(row['created_at']),
            resolvedAt: row['resolved_at'] ? String(row['resolved_at']) : null,
        };
    }

    listPendingApprovals(): McpPendingApprovalRecord[] {
        const rows = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id
                 WHERE a.status = 'pending' ORDER BY a.created_at DESC LIMIT 50`,
            )
            .all() as Array<Record<string, unknown>>;
        return rows.map((row) => this.mapApprovalRow(row));
    }

    resolveApproval(id: string, decision: 'approved' | 'denied'): McpPendingApprovalRecord {
        const now = nowIso();
        const result = this.db
            .prepare(
                `UPDATE mcp_pending_approvals SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'`,
            )
            .run(decision, now, id);
        if (result.changes === 0) throw new Error('Pending approval not found or already resolved.');
        const row = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ?`,
            )
            .get(id) as Record<string, unknown>;
        return this.mapApprovalRow(row);
    }
}
