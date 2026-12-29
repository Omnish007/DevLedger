import type Database from 'better-sqlite3';
import type {
    EntityType,
    McpClientCreateInput,
    McpClientCreateResult,
    McpClientRecord,
    McpGatewayStatus,
    McpPendingApprovalRecord,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import {
    formatMcpApprovalNotificationBody,
    formatMcpApprovalNotificationTitle,
    formatMcpDeniedRetryNotificationBody,
    formatMcpDeniedRetryNotificationTitle,
} from '../../domain/mcp-approval-notification.ts';
import type { DocumentStorageService } from '../services/storage.ts';
import type { InboxNotification, NotificationInboxService } from '../services/notification-inbox.ts';
import type { OllamaService } from '../services/ollama.ts';
import type { SecretBlockService } from '../services/secret-blocks.ts';
import type { BackgroundJobRunner } from '../services/background-job-runner.ts';
import { readAppSettingJson, writeAppSetting } from '../services/app-settings-store.ts';
import { WorkspaceService } from '../services/workspace.ts';
import { WorkspaceOperationsService } from '../services/operations.ts';
import { emptyWorkspaceTrash, purgeFromTrash } from '../services/workspace/trash.ts';
import { APPROVAL_GATED_ACTIONS, getApprovalMutationTopics } from './approvals.ts';
import { McpPolicyService } from './policy.ts';
import { computeToolSchemaHash, executeMcpTool, type McpRuntimeDeps } from './tools.ts';
import { McpHttpTransport } from './transport-http.ts';

const DEFAULT_MCP_HTTP_PORT = 43821;

export interface McpOptionalServices {
    documents?: DocumentStorageService | undefined;
    notifications?: NotificationInboxService | undefined;
    onDispatchNotifications?: ((items: InboxNotification[]) => boolean) | undefined;
    jobs?: BackgroundJobRunner | undefined;
    ollama?: OllamaService | undefined;
    secretBlocks?: SecretBlockService | undefined;
    onRemindersChanged?: (() => void) | undefined;
}

/** Main-process façade coordinating MCP clients, permissions, approvals, and optional loopback HTTP server. */
export class McpGatewayService {
    readonly policy: McpPolicyService;
    private readonly db: Database.Database;
    private readonly deps: McpRuntimeDeps;
    private readonly http: McpHttpTransport;
    private readonly onDispatchNotifications?: ((items: InboxNotification[]) => boolean) | undefined;
    private readonly lastDeniedNotifyAt = new Map<string, number>();

    constructor(
        db: Database.Database,
        workspace: WorkspaceService,
        operations: WorkspaceOperationsService,
        onMutated?: (topics: WorkspaceMutationTopic[]) => void,
        services: McpOptionalServices = {},
    ) {
        this.db = db;
        this.onDispatchNotifications = services.onDispatchNotifications;
        this.policy = new McpPolicyService(
            db,
            (approval) => this.notifyApprovalCreated(approval),
            (approval) => this.notifyDeniedRetry(approval),
        );
        this.policy.pruneExpired();
        this.deps = { db, workspace, operations, policy: this.policy, ...services, onMutated };
        this.http = new McpHttpTransport(this.deps);
    }

    private notifyDeniedRetry(approval: McpPendingApprovalRecord): void {
        const nowMs = Date.now();
        const prevMs = this.lastDeniedNotifyAt.get(approval.id) ?? 0;
        if (nowMs - prevMs < 10_000) return;
        this.lastDeniedNotifyAt.set(approval.id, nowMs);
        try {
            if (this.deps.notifications) {
                const title = formatMcpDeniedRetryNotificationTitle(approval);
                const body = formatMcpDeniedRetryNotificationBody(approval);
                const bucket = Math.floor(nowMs / 10_000);
                const item = this.deps.notifications.createSystemNotification(
                    'system',
                    title,
                    body,
                    `mcp-denied-retry:${approval.id}:${bucket}`,
                    approval.id,
                );
                this.onDispatchNotifications?.([item]);
            }
        } catch (error) {
            console.warn(
                '[DevLedger] Failed to notify about blocked MCP retry:',
                error instanceof Error ? error.message : error,
            );
        }
    }

    private notifyApprovalCreated(approval: McpPendingApprovalRecord): void {
        try {
            if (this.deps.notifications) {
                const title = formatMcpApprovalNotificationTitle(approval);
                const body = formatMcpApprovalNotificationBody(approval);
                const item = this.deps.notifications.createSystemNotification(
                    'system',
                    title,
                    body,
                    `mcp-approval:${approval.id}`,
                    approval.id,
                );
                this.onDispatchNotifications?.([item]);
            }
        } catch (error) {
            console.warn(
                '[DevLedger] Failed to notify about MCP approval request:',
                error instanceof Error ? error.message : error,
            );
        }
        this.deps.onMutated?.(['mcp']);
    }

    getStatus(): McpGatewayStatus {
        const clients = this.policy.listClients();
        const httpStatus = this.http.getStatus();
        return {
            paused: this.policy.isPaused(),
            httpEnabled: httpStatus.running,
            httpPort: httpStatus.port,
            httpUrl: httpStatus.url,
            clientCount: clients.length,
            activeClients: clients.filter((c) => c.enabled).length,
            pendingApprovalCount: this.policy.listPendingApprovals().length,
            toolSchemaHash: computeToolSchemaHash(),
        };
    }

    setPaused(paused: boolean): McpGatewayStatus {
        this.policy.setPaused(paused);
        return this.getStatus();
    }

    listClients(): McpClientRecord[] {
        return this.policy.listClients();
    }

    createClient(input: McpClientCreateInput): McpClientCreateResult {
        return this.policy.createClient(input);
    }

    updateClient(id: string, patch: Parameters<McpPolicyService['updateClient']>[1]): McpClientRecord {
        return this.policy.updateClient(id, patch);
    }

    revokeClient(id: string): void {
        this.policy.revokeClient(id);
    }

    listPendingApprovals(): McpPendingApprovalRecord[] {
        return this.policy.listPendingApprovals();
    }

    listResolvedApprovals(options?: {
        clientId?: string | undefined;
        status?: 'approved' | 'denied' | undefined;
        limit?: number | undefined;
    }): McpPendingApprovalRecord[] {
        return this.policy.listResolvedApprovals(options);
    }

    removeApproval(id: string): void {
        this.policy.removeApproval(id);
        this.deps.onMutated?.(['mcp']);
    }

    clearResolvedApprovals(clientId: string, status?: 'approved' | 'denied'): number {
        const deleted = this.policy.clearResolvedApprovals(clientId, status);
        if (deleted > 0) this.deps.onMutated?.(['mcp']);
        return deleted;
    }

    async resolveApproval(id: string, decision: 'approved' | 'denied'): Promise<McpPendingApprovalRecord> {
        if (decision === 'denied') {
            const denied = this.policy.denyApproval(id);
            this.deps.onMutated?.(['mcp']);
            return denied;
        }
        const claimed = this.policy.claimApproval(id);
        const toolKey = claimed.record.toolName;
        let extraTopics: WorkspaceMutationTopic[] = [];
        try {
            if (toolKey === 'trash:purge') {
                if (!this.deps.documents) throw new Error('Document storage service is unavailable.');
                const entityType = claimed.payload['entityType'] as EntityType | undefined;
                const entityId =
                    typeof claimed.payload['entityId'] === 'string' ? claimed.payload['entityId'] : '';
                if (!entityType || !entityId) {
                    throw new Error('Invalid trash purge approval payload.');
                }
                await purgeFromTrash(this.db, this.deps.documents, entityType, entityId);
                extraTopics = getApprovalMutationTopics(toolKey);
            } else if (toolKey === 'trash:empty') {
                if (!this.deps.documents) throw new Error('Document storage service is unavailable.');
                await emptyWorkspaceTrash(this.db, this.deps.documents);
                extraTopics = getApprovalMutationTopics(toolKey);
            } else if (APPROVAL_GATED_ACTIONS.has(toolKey)) {
                const client = this.policy.getClientById(claimed.record.clientId);
                if (!client || !client.enabled) {
                    throw new Error('MCP client is disabled or no longer exists.');
                }
                const targetTool =
                    typeof claimed.payload['toolName'] === 'string' ? claimed.payload['toolName'] : '';
                const targetArgs =
                    claimed.payload['args'] && typeof claimed.payload['args'] === 'object'
                        ? (claimed.payload['args'] as Record<string, unknown>)
                        : null;
                if (!targetTool || !targetArgs) {
                    throw new Error('Invalid approval payload.');
                }
                executeMcpTool(this.deps, client, targetTool, targetArgs, id, true);
                extraTopics = getApprovalMutationTopics(toolKey);
            }
        } catch (error) {
            this.policy.revertApproval(id);
            throw error;
        }
        this.policy.finalizeApprovedApproval(id, claimed.record.clientId, toolKey, claimed.fingerprint);
        this.deps.onMutated?.(['mcp', ...extraTopics]);
        return claimed.record;
    }

    private getSavedHttpPort(): number {
        const raw = readAppSettingJson<unknown>(this.db, 'mcp.httpPort');
        return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1024 && raw <= 65535
            ? raw
            : DEFAULT_MCP_HTTP_PORT;
    }

    async restoreHttpIfEnabled(): Promise<void> {
        if (readAppSettingJson<unknown>(this.db, 'mcp.httpEnabled') !== true) return;
        try {
            await this.http.start(this.getSavedHttpPort());
            this.deps.onMutated?.(['mcp']);
        } catch (error) {
            console.warn(
                '[DevLedger] Failed to auto-start MCP HTTP endpoint:',
                error instanceof Error ? error.message : error,
            );
        }
    }

    async startHttp(port?: number): Promise<McpGatewayStatus> {
        const targetPort = port ?? this.getSavedHttpPort();
        const started = await this.http.start(targetPort);
        writeAppSetting(this.db, 'mcp.httpEnabled', true);
        writeAppSetting(this.db, 'mcp.httpPort', started.port);
        return this.getStatus();
    }

    async stopHttp(): Promise<McpGatewayStatus> {
        await this.http.stop();
        writeAppSetting(this.db, 'mcp.httpEnabled', false);
        return this.getStatus();
    }

    async dispose(): Promise<void> {
        await this.http.stop();
    }
}
