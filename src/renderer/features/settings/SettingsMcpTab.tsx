import { useCallback, useEffect, useState } from 'react';
import { Copy, Pause, Play, Trash2 } from 'lucide-react';
import type {
    McpClientRecord,
    McpGatewayStatus,
    McpPendingApprovalRecord,
    McpPermissionPreset,
    McpTransport,
} from '@shared/contracts';
import { McpSettingsSkeleton } from '@/components/shared/PageSkeletons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn, friendlyError } from '@/lib/utils';

interface SettingsMcpTabProps {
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
export function SettingsMcpTab({ onMessage, onError }: SettingsMcpTabProps) {
    const [status, setStatus] = useState<McpGatewayStatus | null>(null);
    const [clients, setClients] = useState<McpClientRecord[]>([]);
    const [approvals, setApprovals] = useState<McpPendingApprovalRecord[]>([]);
    const [newName, setNewName] = useState('');
    const [newTransport, setNewTransport] = useState<McpTransport>('stdio');
    const [newPreset, setNewPreset] = useState<McpPermissionPreset>('assistant');
    const [freshToken, setFreshToken] = useState<{ name: string; token: string } | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    const refresh = useCallback(async () => {
        try {
            const [s, c, a] = await Promise.all([
                window.devLedger.mcp.status(),
                window.devLedger.mcp.listClients(),
                window.devLedger.mcp.listApprovals(),
            ]);
            setStatus(s);
            setClients(c);
            setApprovals(a);
        } catch (err) {
            onError(friendlyError(err, 'Could not load MCP gateway status.'));
        } finally {
            setLoading(false);
        }
    }, [onError]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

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
                                <p className="settings-row-title">MCP access (Bring Your Own LLM)</p>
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
                                Uses your existing ChatGPT, Claude, Cursor, or Antigravity subscription — no
                                extra AI engine runs locally.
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
                        clients.map((c) => (
                            <div key={c.id} className="settings-row">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-center gap-2">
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
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:bg-danger-subtle hover:text-danger-foreground"
                                    onClick={() => void window.devLedger.mcp.revokeClient(c.id).then(refresh)}
                                >
                                    <Trash2 className="size-3.5" />
                                    Revoke
                                </Button>
                            </div>
                        ))
                    )}
                </div>
            </section>

            {approvals.length > 0 && (
                <section>
                    <p className="settings-group-label">Pending approvals ({approvals.length})</p>
                    <div className="settings-group">
                        {approvals.map((item) => (
                            <div key={item.id} className="settings-row items-start">
                                <div className="min-w-0 flex-1 space-y-1">
                                    <p className="settings-row-title">
                                        {item.actionLabel ?? item.actionSummary}
                                    </p>
                                    {(item.targetLabel || item.noteTitle || item.projectName) && (
                                        <p className="settings-row-desc text-foreground/85">
                                            {[
                                                item.targetLabel ? `Target: ${item.targetLabel}` : null,
                                                item.noteTitle &&
                                                item.targetLabel !== `note: ${item.noteTitle}`
                                                    ? `Note: ${item.noteTitle}`
                                                    : null,
                                                item.projectName ? `Project: ${item.projectName}` : null,
                                            ]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </p>
                                    )}
                                    {item.reason && (
                                        <p className="settings-row-desc">Reason: {item.reason}</p>
                                    )}
                                    <p className="settings-row-desc tabular-nums" title={item.createdAt}>
                                        Requested by {item.clientName} · {formatApprovalTime(item.createdAt)}
                                    </p>
                                </div>
                                <div className="flex shrink-0 items-center gap-2 pt-0.5">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="h-7.5 px-2.5 text-xs"
                                        onClick={() =>
                                            void window.devLedger.mcp
                                                .resolveApproval(item.id, 'denied')
                                                .then(refresh)
                                        }
                                    >
                                        Deny
                                    </Button>
                                    <Button
                                        size="sm"
                                        className="h-7.5 px-2.5 text-xs"
                                        onClick={() =>
                                            void window.devLedger.mcp
                                                .resolveApproval(item.id, 'approved')
                                                .then(refresh)
                                        }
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
