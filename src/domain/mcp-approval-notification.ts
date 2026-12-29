import type { McpPendingApprovalRecord } from '../shared/contracts.js';

export const MCP_APPROVAL_TITLE_PREFIX = 'AI approval request';
export const MCP_DENIED_RETRY_TITLE_PREFIX = 'AI request blocked';

export function isMcpApprovalNotification(item: {
    kind: string;
    entityType: string;
    title: string;
}): boolean {
    return (
        item.kind === 'system' &&
        item.entityType === 'system' &&
        item.title.startsWith(MCP_APPROVAL_TITLE_PREFIX)
    );
}

export function isMcpDeniedRetryNotification(item: {
    kind: string;
    entityType: string;
    title: string;
}): boolean {
    return (
        item.kind === 'system' &&
        item.entityType === 'system' &&
        item.title.startsWith(MCP_DENIED_RETRY_TITLE_PREFIX)
    );
}

export function isMcpNotification(item: { kind: string; entityType: string; title: string }): boolean {
    return isMcpApprovalNotification(item) || isMcpDeniedRetryNotification(item);
}

export function formatMcpApprovalNotificationTitle(approval: McpPendingApprovalRecord): string {
    return `${MCP_APPROVAL_TITLE_PREFIX} · ${approval.actionLabel ?? approval.actionSummary}`;
}

export function formatMcpDeniedRetryNotificationTitle(approval: McpPendingApprovalRecord): string {
    return `${MCP_DENIED_RETRY_TITLE_PREFIX} · ${approval.actionLabel ?? approval.actionSummary}`;
}

export interface ParsedMcpApprovalNotification {
    variant: 'approval' | 'denied_retry';
    action: string;
    target: string | null;
    note: string | null;
    project: string | null;
    reason: string | null;
    client: string | null;
}

export function parseMcpApprovalNotification(item: {
    title: string;
    body: string;
}): ParsedMcpApprovalNotification {
    const isDenied = item.title.startsWith(MCP_DENIED_RETRY_TITLE_PREFIX);
    const prefix = `${isDenied ? MCP_DENIED_RETRY_TITLE_PREFIX : MCP_APPROVAL_TITLE_PREFIX} · `;
    const action = item.title.startsWith(prefix) ? item.title.slice(prefix.length).trim() : item.title.trim();
    let target: string | null = null;
    let note: string | null = null;
    let project: string | null = null;
    let reason: string | null = null;
    let client: string | null = null;

    for (const rawPart of item.body.split(' · ')) {
        const part = rawPart.trim();
        if (!part || part === 'Previously rejected — click to review') continue;
        if (part.startsWith('Note: ')) note = part.slice('Note: '.length).trim() || null;
        else if (part.startsWith('Project: ')) project = part.slice('Project: '.length).trim() || null;
        else if (part.startsWith('Reason: ')) reason = part.slice('Reason: '.length).trim() || null;
        else if (part.startsWith('By ')) client = part.slice('By '.length).trim() || null;
        else if (!target) target = part;
    }

    return {
        variant: isDenied ? 'denied_retry' : 'approval',
        action,
        target,
        note,
        project,
        reason,
        client,
    };
}

export function formatMcpDeniedRetryNotificationBody(approval: McpPendingApprovalRecord): string {
    const parts = [
        approval.targetLabel ?? null,
        approval.noteTitle && approval.targetLabel !== `note: ${approval.noteTitle}`
            ? `Note: ${approval.noteTitle}`
            : null,
        approval.projectName ? `Project: ${approval.projectName}` : null,
        `By ${approval.clientName}`,
        'Previously rejected — click to review',
    ].filter((part): part is string => Boolean(part));
    return parts.join(' · ');
}

export function formatMcpApprovalNotificationBody(approval: McpPendingApprovalRecord): string {
    const parts = [
        approval.targetLabel ?? null,
        approval.noteTitle && approval.targetLabel !== `note: ${approval.noteTitle}`
            ? `Note: ${approval.noteTitle}`
            : null,
        approval.projectName ? `Project: ${approval.projectName}` : null,
        approval.reason ? `Reason: ${approval.reason}` : null,
        `By ${approval.clientName}`,
    ].filter((part): part is string => Boolean(part));
    return parts.join(' · ');
}
