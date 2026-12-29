import type Database from 'better-sqlite3';
import type {
    McpClientCreateInput,
    McpClientCreateResult,
    McpClientRecord,
    McpGatewayStatus,
    McpPendingApprovalRecord,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import type { DocumentStorageService } from '../services/storage.ts';
import type { NotificationInboxService } from '../services/notification-inbox.ts';
import type { OllamaService } from '../services/ollama.ts';
import type { SecretBlockService } from '../services/secret-blocks.ts';
import type { BackgroundJobRunner } from '../services/background-job-runner.ts';
import { readAppSettingJson, writeAppSetting } from '../services/app-settings-store.ts';
import { WorkspaceService } from '../services/workspace.ts';
import { WorkspaceOperationsService } from '../services/operations.ts';
import { McpPolicyService } from './policy.ts';
import { computeToolSchemaHash, type McpRuntimeDeps } from './tools.ts';
import { McpHttpTransport } from './transport-http.ts';

const DEFAULT_MCP_HTTP_PORT = 43821;

export interface McpOptionalServices {
    documents?: DocumentStorageService | undefined;
    notifications?: NotificationInboxService | undefined;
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

    constructor(
        db: Database.Database,
        workspace: WorkspaceService,
        operations: WorkspaceOperationsService,
        onMutated?: (topics: WorkspaceMutationTopic[]) => void,
        services: McpOptionalServices = {},
    ) {
        this.db = db;
        this.policy = new McpPolicyService(db);
        this.policy.pruneExpired();
        this.deps = { db, workspace, operations, policy: this.policy, ...services, onMutated };
        this.http = new McpHttpTransport(this.deps);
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

    resolveApproval(id: string, decision: 'approved' | 'denied'): McpPendingApprovalRecord {
        return this.policy.resolveApproval(id, decision);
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
