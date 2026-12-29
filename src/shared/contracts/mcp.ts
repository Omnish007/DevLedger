import type { EntityType } from './common.js';

export type NoteLifecycleStatus =
    'active' | 'proposed' | 'accepted' | 'superseded' | 'deprecated' | 'resolved';

export interface NoteFolderRecord {
    id: string;
    projectId: string | null;
    parentId: string | null;
    name: string;
    sortOrder: number;
    createdAt: string;
    updatedAt: string;
}

export interface NoteMemoryCard {
    summary: string;
    keyFacts: string[];
    searchTerms: string[];
    lifecycleStatus: NoteLifecycleStatus;
    supersededById?: string | null | undefined;
}

export interface NoteVersionRecord {
    id: string;
    noteId: string;
    contentVersion: number;
    title: string;
    content: string;
    createdAt: string;
}

export type McpScope =
    'devledger:read' | 'devledger:write' | 'devledger:delete' | 'devledger:purge' | 'devledger:vault';
export type McpTransport = 'stdio' | 'http';
export type McpSecretMode = 'none' | 'meta_only' | 'approval_required';
export type McpAutonomyMode = 'manual' | 'smart_auto' | 'full_auto';
export type McpToolProfile = 'compact' | 'full';
export type McpPermissionPreset = 'read_only' | 'assistant' | 'full_access' | 'custom';

export interface McpClientRecord {
    id: string;
    name: string;
    transport: McpTransport;
    scopes: McpScope[];
    projectIds: string[] | null;
    secretMode: McpSecretMode;
    autonomyMode: McpAutonomyMode;
    toolProfile: McpToolProfile;
    enabled: boolean;
    lastUsedAt: string | null;
    createdAt: string;
}

export interface McpClientCreateInput {
    name: string;
    transport: McpTransport;
    preset?: McpPermissionPreset | undefined;
    scopes?: McpScope[] | undefined;
    projectIds?: string[] | null | undefined;
    secretMode?: McpSecretMode | undefined;
    autonomyMode?: McpAutonomyMode | undefined;
    toolProfile?: McpToolProfile | undefined;
}

export interface McpClientCreateResult {
    client: McpClientRecord;
    token: string;
}

export interface McpPendingApprovalRecord {
    id: string;
    clientId: string;
    clientName: string;
    toolName: string;
    actionSummary: string;
    actionLabel?: string | undefined;
    targetLabel?: string | undefined;
    noteTitle?: string | undefined;
    projectName?: string | undefined;
    targetEntityType?: EntityType | undefined;
    targetEntityId?: string | undefined;
    noteId?: string | undefined;
    projectId?: string | undefined;
    reason?: string | undefined;
    payloadPreview: string;
    status: 'pending' | 'approved' | 'denied' | 'expired';
    createdAt: string;
    resolvedAt: string | null;
}

export interface McpGatewayStatus {
    paused: boolean;
    httpEnabled: boolean;
    httpPort: number | null;
    httpUrl: string | null;
    clientCount: number;
    activeClients: number;
    pendingApprovalCount: number;
    toolSchemaHash: string;
}

export interface ActorContext {
    type: 'human' | 'mcp' | 'system';
    client?: string | undefined;
    requestId?: string | undefined;
}

export interface SearchV2Response<T> {
    items: T[];
    totalMatched: number;
    hidden: { archived: number; locked: number };
    nextCursor?: string | null | undefined;
    suggestNarrowBy?: string[] | undefined;
}

export interface AutoCaptureInput {
    projectHint?: string | null | undefined;
    eventType:
        | 'adr'
        | 'rfc'
        | 'bug_report'
        | 'postmortem'
        | 'meeting'
        | 'runbook'
        | 'task'
        | 'blocker'
        | 'reminder'
        | 'time_entry';
    title: string;
    content: string;
    summary?: string | undefined;
    keyFacts?: string[] | undefined;
    searchTerms?: string[] | undefined;
    tags?: string[] | undefined;
    priority?: 'low' | 'medium' | 'high' | 'urgent' | undefined;
    dueDate?: string | null | undefined;
    reminderDueAt?: string | null | undefined;
    waitingContactName?: string | null | undefined;
    taskId?: string | null | undefined;
    durationMinutes?: number | null | undefined;
    supersedesNoteId?: string | null | undefined;
    idempotencyKey?: string | undefined;
}

export interface AutoCaptureResult {
    receipt: string;
    action: 'created' | 'updated' | 'deduplicated';
    entityType: 'note' | 'task' | 'blocker' | 'reminder' | 'time_entry';
    entityId: string;
    projectId: string | null;
    folderPath?: string | null | undefined;
    tags: string[];
    warnings: string[];
}
