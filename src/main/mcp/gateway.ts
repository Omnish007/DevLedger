import type Database from 'better-sqlite3';
import type {
    McpClientCreateInput,
    McpClientCreateResult,
    McpClientRecord,
    McpGatewayStatus,
    McpPendingApprovalRecord,
    WorkspaceMutationTopic,
} from '../../shared/contracts.js';
import { WorkspaceService } from '../services/workspace.ts';
import { WorkspaceOperationsService } from '../services/operations.ts';
import { McpPolicyService } from './policy.ts';
import { computeToolSchemaHash, type McpRuntimeDeps } from './tools.ts';
import { McpHttpTransport } from './transport-http.ts';

/** Main-process façade coordinating MCP clients, permissions, approvals, and optional loopback HTTP server. */
export class McpGatewayService {
    readonly policy: McpPolicyService;
    private readonly deps: McpRuntimeDeps;
    private readonly http: McpHttpTransport;

    constructor(
        db: Database.Database,
        workspace: WorkspaceService,
        operations: WorkspaceOperationsService,
        onMutated?: (topics: WorkspaceMutationTopic[]) => void,
    ) {
        this.policy = new McpPolicyService(db);
        this.policy.pruneExpired();
        this.deps = { db, workspace, operations, policy: this.policy, onMutated };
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

    async startHttp(port?: number): Promise<McpGatewayStatus> {
        await this.http.start(port);
        return this.getStatus();
    }

    async stopHttp(): Promise<McpGatewayStatus> {
        await this.http.stop();
        return this.getStatus();
    }

    async dispose(): Promise<void> {
        await this.http.stop();
    }
}
