import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Pause, Play, ShieldAlert, Trash2, X } from 'lucide-react';
import type {
    McpClientRecord,
    McpGatewayStatus,
    McpPendingApprovalRecord,
    McpPermissionPreset,
    McpTransport,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { McpSettingsSkeleton } from '@/components/shared/PageSkeletons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { emitNotificationsUpdated } from '@/lib/notifications-client';
import { cn, friendlyError } from '@/lib/utils';
import { ApprovalMetaChips } from './ApprovalMetaChips';

interface SettingsMcpTabProps {
    focusApprovalId?: string | undefined;
    onNavigateTarget?: ((target: WorkspaceNavigationTarget) => void) | undefined;
    onMessage: (message: string) => void;
    onError: (message: string) => void;
}

const approvalTimeFormatter = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

function formatApprovalTime(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : approvalTimeFormatter.format(date);
}

/**
 * Calm macOS/Linear-style MCP Gateway settings using grouped hairline rows
 * and single status dots — matching Offline AI for effortless scanning.
 */
export function SettingsMcpTab({
    focusApprovalId,
    onNavigateTarget,
    onMessage,
    onError,
}: SettingsMcpTabProps) {
    const [status, setStatus] = useState<McpGatewayStatus | null>(null);
    const [clients, setClients] = useState<McpClientRecord[]>([]);
    const [approvals, setApprovals] = useState<McpPendingApprovalRecord[]>([]);
    const [resolvedApprovals, setResolvedApprovals] = useState<McpPendingApprovalRecord[]>([]);
    const [expandedClientId, setExpandedClientId] = useState<string | null>(null);
    const [historyFilter, setHistoryFilter] = useState<'all' | 'approved' | 'denied'>('all');
    const [highlightedId, setHighlightedId] = useState<string | null>(null);
    const [newName, setNewName] = useState('');
    const [newTransport, setNewTransport] = useState<McpTransport>('stdio');
    const [newPreset, setNewPreset] = useState<McpPermissionPreset>('assistant');
    const [freshToken, setFreshToken] = useState<{ name: string; token: string } | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [resolvingId, setResolvingId] = useState<string | null>(null);
    const [removingId, setRemovingId] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        try {
            const [s, c, a, r] = await Promise.all([
                window.devLedger.mcp.status(),
                window.devLedger.mcp.listClients(),
                window.devLedger.mcp.listApprovals(),
                window.devLedger.mcp.listResolvedApprovals({ limit: 200 }),
            ]);
            setStatus(s);
            setClients(c);
            setApprovals(a);
            setResolvedApprovals(r);
        } catch (err) {
            onError(friendlyError(err, 'Could not load MCP gateway status.'));
        } finally {
            setLoading(false);
        }
    }, [onError]);

    const resolvedByClient = useMemo(() => {
        const grouped = new Map<string, McpPendingApprovalRecord[]>();
        for (const item of resolvedApprovals) {
            const list = grouped.get(item.clientId);
            if (list) list.push(item);
            else grouped.set(item.clientId, [item]);
        }
        return grouped;
    }, [resolvedApprovals]);

    useEffect(() => {
        void refresh();
        const offMutated = window.devLedger.events.onWorkspaceMutated((topics) => {
            if (topics.includes('mcp')) void refresh();
        });
        return () => {
            offMutated();
        };
    }, [refresh]);

    useEffect(() => {
        if (!focusApprovalId) return;
        const pendingTarget = approvals.find((item) => item.id === focusApprovalId);
        if (pendingTarget) {
            setHighlightedId(pendingTarget.id);
            const scrollTimer = window.setTimeout(() => {
                document
                    .getElementById(`mcp-pending-${pendingTarget.id}`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 80);
            const clearTimer = window.setTimeout(() => {
                setHighlightedId((curr) => (curr === pendingTarget.id ? null : curr));
            }, 4_500);
            return () => {
                window.clearTimeout(scrollTimer);
                window.clearTimeout(clearTimer);
            };
        }
        const target = resolvedApprovals.find((item) => item.id === focusApprovalId);
        if (!target) return;
        setExpandedClientId(target.clientId);
        setHistoryFilter(target.status === 'denied' ? 'denied' : 'approved');
        setHighlightedId(target.id);
        const scrollTimer = window.setTimeout(() => {
            document
                .getElementById(`mcp-decision-${target.id}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 80);
        const clearTimer = window.setTimeout(() => {
            setHighlightedId((curr) => (curr === target.id ? null : curr));
        }, 4_500);
        return () => {
            window.clearTimeout(scrollTimer);
            window.clearTimeout(clearTimer);
        };
    }, [focusApprovalId, approvals, resolvedApprovals]);

    async function handleCreate() {
        if (!newName.trim()) return;
        setBusy(true);
        try {
            const created = await window.devLedger.mcp.createClient({
                name: newName.trim(),
                transport: newTransport,
                preset: newPreset,
                secretMode: 'meta_only',
                autonomyMode: 'smart_auto',
            });
            setFreshToken({ name: created.client.name, token: created.token });
            setNewName('');
            onMessage(`Created token for “${created.client.name}”. Copy it now — it is shown once.`);
            await refresh();
        } catch (err) {
            onError(friendlyError(err, 'Could not create MCP client.'));
        } finally {
            setBusy(false);
        }
    }

    async function togglePause() {
        if (!status) return;
        setBusy(true);
        try {
            const next = await window.devLedger.mcp.setPaused(!status.paused);
            setStatus(next);
            onMessage(next.paused ? 'MCP gateway paused.' : 'MCP gateway resumed.');
        } catch (err) {
            onError(friendlyError(err, 'Could not update MCP pause state.'));
        } finally {
            setBusy(false);
        }
    }

    async function toggleHttp() {
        if (!status) return;
        setBusy(true);
        try {
            const next = status.httpEnabled
                ? await window.devLedger.mcp.stopHttp()
                : await window.devLedger.mcp.startHttp(43821);
            setStatus(next);
            onMessage(next.httpEnabled ? `HTTP endpoint ready at ${next.httpUrl}` : 'HTTP endpoint stopped.');
        } catch (err) {
            onError(friendlyError(err, 'Could not toggle local HTTP MCP server.'));
        } finally {
            setBusy(false);
        }
    }

    async function handleResolve(item: McpPendingApprovalRecord, decision: 'approved' | 'denied') {
        setResolvingId(item.id);
        try {
            await window.devLedger.mcp.resolveApproval(item.id, decision);
            setApprovals((prev) => prev.filter((row) => row.id !== item.id));
            emitNotificationsUpdated();
            onMessage(
                decision === 'denied'
                    ? 'Approval request denied.'
                    : item.toolName === 'secrets_meta:request_reveal'
                      ? 'Approved — the client can now read redacted .env variable names.'
                      : 'Approval granted and executed.',
            );
            await refresh();
        } catch (err) {
            onError(friendlyError(err, 'Could not resolve approval request.'));
            await refresh();
        } finally {
            setResolvingId(null);
        }
    }

    async function handleRemoveApproval(item: McpPendingApprovalRecord) {
        setRemovingId(item.id);
        try {
            await window.devLedger.mcp.removeApproval(item.id);
            setResolvedApprovals((prev) => prev.filter((row) => row.id !== item.id));
            onMessage(
                item.status === 'denied'
                    ? 'Removed rejection — the AI can request this action again.'
                    : 'Removed approval — future requests will require approval again.',
            );
            await refresh();
        } catch (err) {
            onError(friendlyError(err, 'Could not remove decision record.'));
            await refresh();
        } finally {
            setRemovingId(null);
        }
    }

    async function handleClearClientHistory(clientId: string, filter: 'all' | 'approved' | 'denied') {
        setRemovingId(`clear:${clientId}`);
        try {
            const statusFilter = filter === 'all' ? undefined : filter;
            await window.devLedger.mcp.clearResolvedApprovals(clientId, statusFilter);
            onMessage(
                filter === 'denied'
                    ? 'Cleared rejected decisions for this client.'
                    : filter === 'approved'
                      ? 'Cleared approved decisions for this client.'
                      : 'Cleared decision history for this client.',
            );
            await refresh();
        } catch (err) {
            onError(friendlyError(err, 'Could not clear decision history.'));
        } finally {
            setRemovingId(null);
        }
    }

    if (loading) return <McpSettingsSkeleton />;

    const isPaused = Boolean(status?.paused);

    return (
        <div className="space-y-6">
            <section>
                <p className="settings-group-label">Gateway</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                                <p className="settings-row-title">MCP access</p>
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            'size-1.5 rounded-full',
                                            isPaused ? 'bg-warning' : 'bg-success',
                                        )}
                                    />
                                    {isPaused ? 'Paused' : 'Active'}
                                </span>
                            </div>
                            <p className="settings-row-desc">
                                Uses your existing ChatGPT, Claude, Cursor, or Antigravity subscription.
                            </p>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-8 px-3 text-xs"
                                disabled={busy}
                                onClick={() => void toggleHttp()}
                            >
                                {status?.httpEnabled ? 'Stop HTTP' : 'Enable HTTP'}
                            </Button>
                            <Button
                                size="sm"
                                variant={isPaused ? 'default' : 'ghost'}
                                className={cn(
                                    'h-8 gap-1.5 px-3 text-xs',
                                    !isPaused && 'text-danger-foreground hover:bg-danger-subtle',
                                )}
                                disabled={busy}
                                onClick={() => void togglePause()}
                            >
                                {isPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
                                {isPaused ? 'Resume' : 'Pause all'}
                            </Button>
                        </div>
                    </div>

                    {status?.httpUrl && (
                        <div className="settings-row">
                            <div className="space-y-0.5">
                                <p className="settings-row-title">Local HTTP endpoint</p>
                                <p className="settings-row-desc">
                                    Expose through Cloudflare Tunnel or Tailscale Funnel to connect ChatGPT.
                                </p>
                            </div>
                            <code className="rounded border border-border/75 bg-surface-subtle/60 px-2.5 py-1 font-mono text-[11.5px] text-foreground">
                                {status.httpUrl}
                            </code>
                        </div>
                    )}
                </div>
            </section>

            <section>
                <p className="settings-group-label">New token</p>
                <div className="settings-group">
                    <div className="grid gap-2.5 p-4 sm:grid-cols-[minmax(0,1fr)_132px_180px_auto]">
                        <Input
                            aria-label="MCP client name"
                            placeholder="Client name (e.g. Claude Code, ChatGPT)"
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            className="h-8 text-xs"
                        />
                        <NativeSelect
                            aria-label="MCP transport"
                            value={newTransport}
                            onChange={(e) => setNewTransport(e.target.value as McpTransport)}
                            className="h-8 text-xs"
                        >
                            <NativeSelectOption value="stdio">Local stdio</NativeSelectOption>
                            <NativeSelectOption value="http">Remote HTTP</NativeSelectOption>
                        </NativeSelect>
                        <NativeSelect
                            aria-label="MCP access profile"
                            value={newPreset}
                            onChange={(e) => setNewPreset(e.target.value as McpPermissionPreset)}
                            className="h-8 text-xs"
                        >
                            <NativeSelectOption value="read_only">Read-only</NativeSelectOption>
                            <NativeSelectOption value="assistant">Read + write</NativeSelectOption>
                            <NativeSelectOption value="full_access">Full (+ soft-delete)</NativeSelectOption>
                        </NativeSelect>
                        <Button
                            size="sm"
                            className="h-8 px-3.5 text-xs"
                            disabled={busy || !newName.trim()}
                            onClick={() => void handleCreate()}
                        >
                            Create
                        </Button>
                    </div>

                    {freshToken && (
                        <div className="border-t border-border/70 bg-surface-subtle/40 px-4 py-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-foreground">
                                    Copy token for {freshToken.name}{' '}
                                    <span className="font-normal text-muted-foreground">(shown once)</span>
                                </span>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-[11px] text-muted-foreground"
                                    onClick={() => setFreshToken(null)}
                                >
                                    Dismiss
                                </Button>
                            </div>
                            <div className="mt-2 flex items-center gap-2">
                                <code className="flex-1 truncate rounded border border-border/75 bg-card px-2.5 py-1.5 font-mono text-[11.5px]">
                                    {freshToken.token}
                                </code>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-8 gap-1.5 text-xs"
                                    onClick={() => {
                                        void navigator.clipboard.writeText(freshToken.token);
                                        onMessage('Token copied to clipboard.');
                                    }}
                                >
                                    <Copy className="size-3.5" />
                                    Copy
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </section>

            <section>
                <p className="settings-group-label">Connected clients ({clients.length})</p>
                <div className="settings-group">
                    {clients.length === 0 ? (
                        <p className="px-4 py-5 text-xs text-muted-foreground">
                            No clients connected yet. Create a token above to link an AI app.
                        </p>
                    ) : (
                        clients.map((c) => {
                            const clientHistory = resolvedByClient.get(c.id) ?? [];
                            const approvedCount = clientHistory.filter(
                                (item) => item.status === 'approved',
                            ).length;
                            const deniedCount = clientHistory.filter(
                                (item) => item.status === 'denied',
                            ).length;
                            const isExpanded = expandedClientId === c.id;
                            const visibleHistory =
                                historyFilter === 'all'
                                    ? clientHistory
                                    : clientHistory.filter((item) => item.status === historyFilter);

                            return (
                                <div key={c.id} className="border-t border-border/70 first:border-t-0">
                                    <div className="settings-row border-t-0">
                                        <div className="min-w-0 flex-1 space-y-0.5">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <p className="settings-row-title">{c.name}</p>
                                                <span className="text-[11px] text-muted-foreground">
                                                    {c.transport} · {c.scopes.length} scope
                                                    {c.scopes.length > 1 ? 's' : ''}
                                                </span>
                                            </div>
                                            <p className="settings-row-desc font-mono text-[11px]">
                                                {c.scopes.map((s) => s.replace('devledger:', '')).join(' · ')}
                                            </p>
                                        </div>
                                        <div className="flex shrink-0 items-center gap-1.5">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                aria-expanded={isExpanded}
                                                className="h-7 gap-1 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
                                                onClick={() => {
                                                    setExpandedClientId(isExpanded ? null : c.id);
                                                    setHistoryFilter('all');
                                                }}
                                            >
                                                {isExpanded ? (
                                                    <ChevronDown className="size-3.5" />
                                                ) : (
                                                    <ChevronRight className="size-3.5" />
                                                )}
                                                {clientHistory.length === 0
                                                    ? 'Decisions (0)'
                                                    : `${approvedCount} approved · ${deniedCount} rejected`}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:bg-danger-subtle hover:text-danger-foreground"
                                                onClick={() =>
                                                    void window.devLedger.mcp.revokeClient(c.id).then(refresh)
                                                }
                                            >
                                                <Trash2 className="size-3.5" />
                                                Revoke
                                            </Button>
                                        </div>
                                    </div>

                                    {isExpanded && (
                                        <div className="border-t border-border/55 bg-surface-subtle/35 px-4 py-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                                                <div
                                                    className="workspace-segmented"
                                                    role="group"
                                                    aria-label={`Filter decisions for ${c.name}`}
                                                >
                                                    {(
                                                        [
                                                            ['all', `All (${clientHistory.length})`],
                                                            ['approved', `Approved (${approvedCount})`],
                                                            ['denied', `Rejected (${deniedCount})`],
                                                        ] as const
                                                    ).map(([tab, label]) => (
                                                        <button
                                                            key={tab}
                                                            type="button"
                                                            aria-pressed={historyFilter === tab}
                                                            data-active={historyFilter === tab}
                                                            onClick={() => setHistoryFilter(tab)}
                                                            className="workspace-segmented-item"
                                                        >
                                                            {label}
                                                        </button>
                                                    ))}
                                                </div>
                                                {visibleHistory.length > 0 && (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="ghost"
                                                        disabled={removingId === `clear:${c.id}`}
                                                        className="h-7 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
                                                        onClick={() =>
                                                            void handleClearClientHistory(c.id, historyFilter)
                                                        }
                                                    >
                                                        {historyFilter === 'denied'
                                                            ? 'Clear rejected'
                                                            : historyFilter === 'approved'
                                                              ? 'Clear approved'
                                                              : 'Clear all'}
                                                    </Button>
                                                )}
                                            </div>

                                            {visibleHistory.length === 0 ? (
                                                <p className="py-2 text-xs text-muted-foreground">
                                                    {clientHistory.length === 0
                                                        ? 'No approved or rejected requests recorded for this client yet.'
                                                        : 'No decisions match this filter.'}
                                                </p>
                                            ) : (
                                                <div className="divide-y divide-border/55 rounded-lg border border-border/70 bg-card">
                                                    {visibleHistory.map((item) => {
                                                        const isApproved = item.status === 'approved';
                                                        const timestamp = item.resolvedAt ?? item.createdAt;
                                                        return (
                                                            <div
                                                                key={item.id}
                                                                id={`mcp-decision-${item.id}`}
                                                                className={cn(
                                                                    'flex flex-col gap-3 px-4 py-3.5 transition-colors sm:flex-row sm:items-start sm:justify-between',
                                                                    highlightedId === item.id &&
                                                                        (isApproved
                                                                            ? 'bg-success-subtle/35 ring-2 ring-inset ring-success/45'
                                                                            : 'bg-danger-subtle/35 ring-2 ring-inset ring-danger/45'),
                                                                )}
                                                            >
                                                                <div className="min-w-0 flex-1 space-y-2">
                                                                    <div className="flex flex-wrap items-center gap-2">
                                                                        <span
                                                                            className={cn(
                                                                                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                                                                                isApproved
                                                                                    ? 'bg-success-subtle text-success-foreground'
                                                                                    : 'bg-danger-subtle text-danger-foreground',
                                                                            )}
                                                                        >
                                                                            <span
                                                                                aria-hidden="true"
                                                                                className={cn(
                                                                                    'size-1.5 rounded-full',
                                                                                    isApproved
                                                                                        ? 'bg-success'
                                                                                        : 'bg-danger',
                                                                                )}
                                                                            />
                                                                            {isApproved
                                                                                ? 'Approved'
                                                                                : 'Rejected'}
                                                                        </span>
                                                                        <p className="truncate text-[13px] font-medium text-foreground">
                                                                            {item.actionLabel ??
                                                                                item.actionSummary}
                                                                        </p>
                                                                    </div>
                                                                    <ApprovalMetaChips
                                                                        item={item}
                                                                        size="sm"
                                                                        onNavigateTarget={onNavigateTarget}
                                                                    />
                                                                    {item.reason && (
                                                                        <p className="rounded-md border border-border/55 bg-surface-subtle/45 px-2.5 py-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
                                                                            <span className="font-medium text-foreground/80">
                                                                                Reason:{' '}
                                                                            </span>
                                                                            {item.reason}
                                                                        </p>
                                                                    )}
                                                                    <p
                                                                        className="text-[11px] tabular-nums text-muted-foreground"
                                                                        title={timestamp}
                                                                    >
                                                                        {isApproved ? 'Approved' : 'Rejected'}{' '}
                                                                        {formatApprovalTime(timestamp)}
                                                                    </p>
                                                                </div>
                                                                <Button
                                                                    type="button"
                                                                    size="sm"
                                                                    variant="ghost"
                                                                    disabled={removingId === item.id}
                                                                    title={
                                                                        isApproved
                                                                            ? 'Remove approval (future requests will ask again)'
                                                                            : 'Remove rejection (allow AI to re-request)'
                                                                    }
                                                                    className="h-7 shrink-0 gap-1 self-start px-2.5 text-[11.5px] text-muted-foreground hover:bg-danger-subtle hover:text-danger-foreground"
                                                                    onClick={() =>
                                                                        void handleRemoveApproval(item)
                                                                    }
                                                                >
                                                                    <X className="size-3.5" />
                                                                    Remove
                                                                </Button>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })
                    )}
                </div>
            </section>

            {approvals.length > 0 && (
                <section>
                    <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
                        <div className="flex items-center gap-2">
                            <p className="settings-group-label mb-0">Pending approvals</p>
                            <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-warning/25 bg-warning-subtle px-1.5 py-0.5 text-[10.5px] font-semibold leading-none tabular-nums text-warning-foreground">
                                {approvals.length}
                            </span>
                        </div>
                        <span className="text-[11px] text-muted-foreground">
                            Review before AI executes sensitive actions
                        </span>
                    </div>
                    <div className="settings-group divide-y divide-border/65">
                        {approvals.map((item) => (
                            <div
                                key={item.id}
                                id={`mcp-pending-${item.id}`}
                                className={cn(
                                    'flex flex-col gap-4 p-4 transition-colors sm:flex-row sm:items-start sm:justify-between sm:gap-5 sm:px-5 sm:py-4.5',
                                    highlightedId === item.id &&
                                        'bg-warning-subtle/25 ring-2 ring-inset ring-warning/45',
                                )}
                            >
                                <div className="flex min-w-0 flex-1 items-start gap-3.5">
                                    <div
                                        aria-hidden="true"
                                        className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg border border-warning/25 bg-warning-subtle text-warning"
                                    >
                                        <ShieldAlert className="size-4" />
                                    </div>

                                    <div className="min-w-0 flex-1 space-y-2.5">
                                        <div className="space-y-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <p className="text-[13.5px] font-semibold leading-snug text-foreground">
                                                    {item.actionLabel ?? item.actionSummary}
                                                </p>
                                                <span className="inline-flex items-center gap-1 rounded-full border border-warning/25 bg-warning-subtle px-2 py-0.5 text-[10.5px] font-medium leading-none text-warning-foreground">
                                                    <span
                                                        aria-hidden="true"
                                                        className="size-1.5 rounded-full bg-warning"
                                                    />
                                                    Pending
                                                </span>
                                            </div>
                                            <p
                                                className="text-[11.5px] tabular-nums text-muted-foreground"
                                                title={item.createdAt}
                                            >
                                                Requested by{' '}
                                                <span className="font-medium text-foreground/85">
                                                    {item.clientName}
                                                </span>{' '}
                                                · {formatApprovalTime(item.createdAt)}
                                            </p>
                                        </div>

                                        <ApprovalMetaChips
                                            item={item}
                                            size="md"
                                            onNavigateTarget={onNavigateTarget}
                                        />

                                        {item.reason && (
                                            <p className="rounded-lg border border-border/60 bg-surface-subtle/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                                                <span className="font-medium text-foreground/80">
                                                    Reason:{' '}
                                                </span>
                                                {item.reason}
                                            </p>
                                        )}
                                    </div>
                                </div>

                                <div className="flex shrink-0 items-center gap-2 pl-12.5 sm:pl-0 sm:pt-0.5">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-8 px-3.5 text-xs"
                                        disabled={resolvingId === item.id}
                                        onClick={() => void handleResolve(item, 'denied')}
                                    >
                                        Deny
                                    </Button>
                                    <Button
                                        size="sm"
                                        className="h-8 px-3.5 text-xs font-medium"
                                        disabled={resolvingId === item.id}
                                        onClick={() => void handleResolve(item, 'approved')}
                                    >
                                        Approve
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}
