import { ArrowUpRight, Ban, FileText, FolderKanban, KeyRound, ShieldAlert, X } from 'lucide-react';
import { parseMcpApprovalNotification } from '@domain/mcp-approval-notification';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface McpApprovalToastProps {
    title: string;
    body: string;
    onReview: () => void;
    onDismiss: () => void;
}

export function McpApprovalToast({ title, body, onReview, onDismiss }: McpApprovalToastProps) {
    const parsed = parseMcpApprovalNotification({ title, body });
    const isDenied = parsed.variant === 'denied_retry';
    const Icon = isDenied ? Ban : ShieldAlert;
    const hasChips = Boolean(parsed.target || parsed.note || parsed.project);

    return (
        <div
            role="status"
            className="w-[392px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border/90 bg-popover/98 text-popover-foreground shadow-[var(--shadow-popover)] backdrop-blur-md"
        >
            <div className="p-4">
                <div className="flex items-start gap-3">
                    <div
                        aria-hidden="true"
                        className={cn(
                            'mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border',
                            isDenied
                                ? 'border-danger/25 bg-danger-subtle text-danger'
                                : 'border-warning/25 bg-warning-subtle text-warning',
                        )}
                    >
                        <Icon className="size-4" />
                    </div>

                    <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                    className={cn(
                                        'text-[11px] font-semibold tracking-[0.01em]',
                                        isDenied ? 'text-danger-foreground' : 'text-warning-foreground',
                                    )}
                                >
                                    {isDenied ? 'Blocked · Previously Rejected' : 'AI Approval Request'}
                                </span>
                                {parsed.client && (
                                    <span className="inline-flex shrink-0 items-center rounded-full border border-border/75 bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
                                        {parsed.client}
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                aria-label="Dismiss notification"
                                onClick={onDismiss}
                                className="-mr-1 -mt-0.5 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                                <X className="size-3.5" />
                            </button>
                        </div>

                        <p className="mt-1 text-[13.5px] font-semibold leading-snug text-foreground">
                            {parsed.action}
                        </p>
                    </div>
                </div>

                {hasChips && (
                    <div className="mt-3 flex flex-wrap items-center gap-1.5 pl-11">
                        {parsed.target && (
                            <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-surface-subtle/75 px-2 py-0.5 text-[11px] text-foreground/90">
                                <KeyRound className="size-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">{parsed.target}</span>
                            </span>
                        )}
                        {parsed.note && (
                            <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-surface-subtle/75 px-2 py-0.5 text-[11px] text-foreground/90">
                                <FileText className="size-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">{parsed.note}</span>
                            </span>
                        )}
                        {parsed.project && (
                            <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/70 bg-surface-subtle/75 px-2 py-0.5 text-[11px] text-foreground/90">
                                <FolderKanban className="size-3 shrink-0 text-muted-foreground" />
                                <span className="truncate">{parsed.project}</span>
                            </span>
                        )}
                    </div>
                )}

                {parsed.reason && (
                    <div className="mt-2.5 pl-11">
                        <p className="line-clamp-2 rounded-lg border border-border/60 bg-surface-subtle/55 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                            {parsed.reason}
                        </p>
                    </div>
                )}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-border/65 bg-surface-subtle/35 px-4 py-2.5">
                <span className="text-[11px] text-muted-foreground">
                    {isDenied ? 'Remove rejection to allow re-request' : 'Awaiting your decision'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                        onClick={onDismiss}
                    >
                        Dismiss
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        className="h-7 gap-1 px-2.5 text-xs font-medium"
                        onClick={onReview}
                    >
                        {isDenied ? 'Open decision' : 'Review request'}
                        <ArrowUpRight className="size-3.5" />
                    </Button>
                </div>
            </div>
        </div>
    );
}
