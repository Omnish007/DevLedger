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
import { computeApprovalFingerprint, describeApproval } from './approvals.ts';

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
    private readonly onApprovalCreated?: ((approval: McpPendingApprovalRecord) => void) | undefined;
    private readonly onDeniedRetry?: ((approval: McpPendingApprovalRecord) => void) | undefined;
    private readonly writeBuckets = new Map<string, number[]>();
    private readonly selectClientByHashStmt: Database.Statement<[string]>;
    private readonly touchClientUsedStmt: Database.Statement<[string, string]>;

    constructor(
        db: Database.Database,
        onApprovalCreated?: (approval: McpPendingApprovalRecord) => void,
        onDeniedRetry?: (approval: McpPendingApprovalRecord) => void,
    ) {
        this.db = db;
        this.onApprovalCreated = onApprovalCreated;
        this.onDeniedRetry = onDeniedRetry;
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

    getClientById(id: string): McpClientRecord | null {
        const row = this.db.prepare('SELECT * FROM mcp_clients WHERE id = ?').get(id) as
            Record<string, unknown> | undefined;
        return row ? mapClient(row) : null;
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
        const withFingerprint: Record<string, unknown> = {
            ...payload,
            fingerprint:
                typeof payload['fingerprint'] === 'string' && payload['fingerprint']
                    ? payload['fingerprint']
                    : computeApprovalFingerprint(toolName, payload),
        };
        this.db
            .prepare(
                `INSERT INTO mcp_pending_approvals (id, client_id, tool_name, action_summary, payload_json, status, created_at)
                 VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
            )
            .run(id, clientId, toolName, actionSummary, JSON.stringify(withFingerprint), now);
        const row = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ?`,
            )
            .get(id) as Record<string, unknown>;
        const record = this.mapApprovalRow(row);
        this.onApprovalCreated?.(record);
        return record;
    }

    private parsePayload(raw: unknown): Record<string, unknown> {
        try {
            const parsed = JSON.parse(String(raw ?? '{}')) as unknown;
            return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
        } catch {
            return {};
        }
    }

    private rowFingerprint(toolName: string, payload: Record<string, unknown>): string {
        return typeof payload['fingerprint'] === 'string' && payload['fingerprint']
            ? payload['fingerprint']
            : computeApprovalFingerprint(toolName, payload);
    }

    findApprovalByFingerprint(
        clientId: string,
        toolName: string,
        fingerprint: string,
    ): { id: string; status: 'pending' | 'approved' | 'denied' } | null {
        const rows = this.db
            .prepare(
                `SELECT id, status, payload_json FROM mcp_pending_approvals
                 WHERE client_id = ? AND tool_name = ?
                   AND status IN ('pending', 'approved', 'denied')
                 ORDER BY created_at DESC LIMIT 100`,
            )
            .all(clientId, toolName) as Array<{
            id: string;
            status: 'pending' | 'approved' | 'denied';
            payload_json: string;
        }>;
        for (const row of rows) {
            const payload = this.parsePayload(row.payload_json);
            if (this.rowFingerprint(toolName, payload) === fingerprint) {
                return { id: row.id, status: row.status };
            }
        }
        return null;
    }

    getApprovalById(
        clientId: string,
        approvalId: string,
    ): {
        id: string;
        toolName: string;
        status: McpPendingApprovalRecord['status'];
        payload: Record<string, unknown>;
    } | null {
        const row = this.db
            .prepare(
                `SELECT id, tool_name, status, payload_json FROM mcp_pending_approvals
                 WHERE id = ? AND client_id = ?`,
            )
            .get(approvalId, clientId) as
            | {
                  id: string;
                  tool_name: string;
                  status: McpPendingApprovalRecord['status'];
                  payload_json: string;
              }
            | undefined;
        if (!row) return null;
        return {
            id: row.id,
            toolName: row.tool_name,
            status: row.status,
            payload: this.parsePayload(row.payload_json),
        };
    }

    private findDuplicatePendingIds(
        clientId: string,
        toolName: string,
        fingerprint: string,
        excludeId: string,
    ): string[] {
        const rows = this.db
            .prepare(
                `SELECT id, payload_json FROM mcp_pending_approvals
                 WHERE client_id = ? AND tool_name = ? AND status = 'pending' AND id != ?`,
            )
            .all(clientId, toolName, excludeId) as Array<{ id: string; payload_json: string }>;
        return rows
            .filter(
                (row) => this.rowFingerprint(toolName, this.parsePayload(row.payload_json)) === fingerprint,
            )
            .map((row) => row.id);
    }

    private dismissApprovalNotifications(ids: string[], timestamp = nowIso()): void {
        if (!ids.length) return;
        const placeholders = ids.map(() => '?').join(',');
        try {
            this.db
                .prepare(
                    `UPDATE notifications SET status = 'dismissed', dismissed_at = ?
                     WHERE entity_type = 'system' AND kind = 'system'
                       AND entity_id IN (${placeholders}) AND status != 'dismissed'`,
                )
                .run(timestamp, ...ids);
        } catch {
            /* Ignore if notifications table is unavailable in minimal unit test DBs. */
        }
    }

    private mapApprovalRow(row: Record<string, unknown>): McpPendingApprovalRecord {
        const toolName = String(row['tool_name']);
        const actionSummary = String(row['action_summary']);
        const rawPayload = String(row['payload_json'] ?? '{}');
        const payload = this.parsePayload(rawPayload);
        const meta = describeApproval(this.db, toolName, actionSummary, payload);

        return {
            id: String(row['id']),
            clientId: String(row['client_id']),
            clientName: String(row['client_name'] ?? 'MCP client'),
            toolName,
            actionSummary,
            actionLabel: meta.actionLabel,
            targetLabel: meta.targetLabel,
            noteTitle: meta.noteTitle,
            projectName: meta.projectName,
            targetEntityType: meta.targetEntityType,
            targetEntityId: meta.targetEntityId,
            noteId: meta.noteId,
            projectId: meta.projectId,
            reason: meta.reason,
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

    listResolvedApprovals(options?: {
        clientId?: string | undefined;
        status?: 'approved' | 'denied' | undefined;
        limit?: number | undefined;
    }): McpPendingApprovalRecord[] {
        const clauses: string[] = [];
        const params: Array<string | number> = [];
        if (options?.status === 'approved' || options?.status === 'denied') {
            clauses.push('a.status = ?');
            params.push(options.status);
        } else {
            clauses.push("a.status IN ('approved', 'denied')");
        }
        if (options?.clientId) {
            clauses.push('a.client_id = ?');
            params.push(options.clientId);
        }
        const limit = Math.max(1, Math.min(200, Math.trunc(options?.limit ?? 100)));
        params.push(limit);
        const rows = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id
                 WHERE ${clauses.join(' AND ')}
                 ORDER BY COALESCE(a.resolved_at, a.created_at) DESC LIMIT ?`,
            )
            .all(...params) as Array<Record<string, unknown>>;
        return rows.map((row) => this.mapApprovalRow(row));
    }

    removeApproval(id: string): void {
        const result = this.db
            .prepare(
                `DELETE FROM mcp_pending_approvals
                 WHERE id = ? AND status IN ('approved', 'denied', 'expired')`,
            )
            .run(id);
        if (result.changes === 0) {
            throw new Error(
                'Resolved approval record not found (pending requests must be approved or denied first).',
            );
        }
        this.dismissApprovalNotifications([id]);
    }

    notifyDeniedRetry(approvalId: string): void {
        if (!this.onDeniedRetry) return;
        const row = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ? AND a.status = 'denied'`,
            )
            .get(approvalId) as Record<string, unknown> | undefined;
        if (!row) return;
        this.onDeniedRetry(this.mapApprovalRow(row));
    }

    clearResolvedApprovals(clientId: string, status?: 'approved' | 'denied'): number {
        if (status === 'approved' || status === 'denied') {
            return this.db
                .prepare('DELETE FROM mcp_pending_approvals WHERE client_id = ? AND status = ?')
                .run(clientId, status).changes;
        }
        return this.db
            .prepare(
                "DELETE FROM mcp_pending_approvals WHERE client_id = ? AND status IN ('approved', 'denied', 'expired')",
            )
            .run(clientId).changes;
    }

    claimApproval(id: string): {
        record: McpPendingApprovalRecord;
        payload: Record<string, unknown>;
        fingerprint: string;
    } {
        const now = nowIso();
        const result = this.db
            .prepare(
                `UPDATE mcp_pending_approvals SET status = 'approved', resolved_at = ?
                 WHERE id = ? AND status = 'pending'`,
            )
            .run(now, id);
        if (result.changes === 0) throw new Error('Pending approval not found or already resolved.');
        const row = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ?`,
            )
            .get(id) as Record<string, unknown>;
        const payload = this.parsePayload(row['payload_json']);
        const fingerprint = this.rowFingerprint(String(row['tool_name']), payload);
        return { record: this.mapApprovalRow(row), payload, fingerprint };
    }

    revertApproval(id: string): void {
        this.db
            .prepare(
                `UPDATE mcp_pending_approvals SET status = 'pending', resolved_at = NULL
                 WHERE id = ? AND status = 'approved'`,
            )
            .run(id);
    }

    finalizeApprovedApproval(id: string, clientId: string, toolName: string, fingerprint: string): void {
        const now = nowIso();
        const duplicateIds = this.findDuplicatePendingIds(clientId, toolName, fingerprint, id);
        if (duplicateIds.length) {
            const placeholders = duplicateIds.map(() => '?').join(',');
            this.db
                .prepare(
                    `UPDATE mcp_pending_approvals SET status = 'expired', resolved_at = ?
                     WHERE id IN (${placeholders}) AND status = 'pending'`,
                )
                .run(now, ...duplicateIds);
        }
        this.dismissApprovalNotifications([id, ...duplicateIds], now);
    }

    denyApproval(id: string): McpPendingApprovalRecord {
        const now = nowIso();
        const existing = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ?`,
            )
            .get(id) as Record<string, unknown> | undefined;
        if (!existing || existing['status'] !== 'pending') {
            throw new Error('Pending approval not found or already resolved.');
        }
        const toolName = String(existing['tool_name']);
        const clientId = String(existing['client_id']);
        const fingerprint = this.rowFingerprint(toolName, this.parsePayload(existing['payload_json']));
        const duplicateIds = this.findDuplicatePendingIds(clientId, toolName, fingerprint, id);
        const allIds = [id, ...duplicateIds];
        const placeholders = allIds.map(() => '?').join(',');
        this.db
            .prepare(
                `UPDATE mcp_pending_approvals SET status = 'denied', resolved_at = ?
                 WHERE id IN (${placeholders}) AND status = 'pending'`,
            )
            .run(now, ...allIds);
        this.dismissApprovalNotifications(allIds, now);
        const updated = this.db
            .prepare(
                `SELECT a.*, c.name AS client_name FROM mcp_pending_approvals a
                 LEFT JOIN mcp_clients c ON c.id = a.client_id WHERE a.id = ?`,
            )
            .get(id) as Record<string, unknown>;
        return this.mapApprovalRow(updated);
    }

    resolveApproval(id: string, decision: 'approved' | 'denied'): McpPendingApprovalRecord {
        if (decision === 'denied') return this.denyApproval(id);
        const claimed = this.claimApproval(id);
        this.finalizeApprovedApproval(
            id,
            claimed.record.clientId,
            claimed.record.toolName,
            claimed.fingerprint,
        );
        return claimed.record;
    }
}
