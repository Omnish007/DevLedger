import { useState } from 'react';
import {
    AlarmClock,
    AlertTriangle,
    ArrowUpRight,
    Check,
    CheckCircle2,
    Circle,
    PauseCircle,
    UserRound,
} from 'lucide-react';
import type {
    DashboardBlockedItem,
    DashboardReminderItem,
    TaskRecord,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { formatDate, formatRelative } from '@/lib/utils';

interface DashboardAttentionQueueProps {
    loading: boolean;
    overdueItems: TaskRecord[];
    blockedItems: DashboardBlockedItem[];
    waitingItems: TaskRecord[];
    dueReminders: DashboardReminderItem[];
    projectName: (projectId: string | null) => string;
    onOpenTasks: () => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    onCompleteTask?: ((taskId: string) => Promise<void>) | undefined;
    onResolveBlocker?: ((blockerId: string) => Promise<void>) | undefined;
    onReminderAction?: ((id: string, action: 'snooze' | 'dismiss') => Promise<void>) | undefined;
}

export function DashboardAttentionQueue({
    loading,
    overdueItems,
    blockedItems,
    waitingItems,
    dueReminders,
    projectName,
    onOpenTasks,
    onNavigateTarget,
    onCompleteTask,
    onResolveBlocker,
    onReminderAction,
}: DashboardAttentionQueueProps) {
    const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
    const totalCount = overdueItems.length + blockedItems.length + waitingItems.length + dueReminders.length;

    async function runAction(key: string, fn: () => Promise<void>) {
        if (busyKeys.has(key)) return;
        setBusyKeys((prev) => new Set(prev).add(key));
        try {
            await fn();
        } catch {
            /* Action errors are surfaced by the route caller. */
        } finally {
            setBusyKeys((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
        }
    }

    if (totalCount === 0) {
        if (loading) return null;
        return (
            <div className="settings-group">
                <div className="flex items-center gap-2.5 px-4 py-2.5 text-xs text-muted-foreground">
                    <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-hidden="true" />
                    <span>Clear runway — no overdue deadlines, active blockers, or due reminders.</span>
                </div>
            </div>
        );
    }

    return (
        <section>
            <div className="flex items-center justify-between pr-0.5">
                <div className="flex items-center gap-2">
                    <h2 className="settings-group-label mb-0 pb-1.5">Needs attention</h2>
                    <span className="mb-1.5 font-mono text-[11px] text-warning-foreground tabular-nums">
                        {totalCount}
                    </span>
                </div>
                <button
                    type="button"
                    onClick={onOpenTasks}
                    className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    Review in Tasks <ArrowUpRight className="size-3" />
                </button>
            </div>

            <div className="settings-group divide-y divide-border/65">
                {overdueItems.map((task) => (
                    <div key={`overdue-${task.id}`} className="flex items-center gap-3 px-4 py-2.5">
                        {onCompleteTask && (
                            <button
                                type="button"
                                aria-label={`Complete ${task.title}`}
                                disabled={busyKeys.has(`complete:${task.id}`)}
                                onClick={() =>
                                    void runAction(`complete:${task.id}`, () => onCompleteTask(task.id))
                                }
                                className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-success-subtle hover:text-success-foreground"
                            >
                                <Circle className="size-3.5" />
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() =>
                                onNavigateTarget({
                                    view: 'tasks',
                                    recordId: task.id,
                                    projectId: task.projectId,
                                })
                            }
                            className="min-w-0 flex-1 text-left"
                        >
                            <div className="truncate text-[13px] font-medium text-foreground hover:text-primary">
                                {task.title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <span>{projectName(task.projectId)}</span>
                                <span>·</span>
                                <span className="font-medium text-danger-foreground tabular-nums">
                                    Overdue {formatRelative(task.dueDate ?? task.dueAt!)}
                                </span>
                            </div>
                        </button>
                    </div>
                ))}

                {blockedItems.map((item) => (
                    <div
                        key={`blocked-${item.task.id}`}
                        className="flex flex-wrap items-center gap-3 px-4 py-2.5"
                    >
                        <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <button
                                type="button"
                                onClick={() =>
                                    onNavigateTarget({
                                        view: 'tasks',
                                        recordId: item.task.id,
                                        projectId: item.task.projectId,
                                    })
                                }
                                className="max-w-full truncate text-left text-[13px] font-medium text-foreground hover:text-primary"
                            >
                                {item.task.title}
                            </button>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                <span className="text-warning-foreground">{item.reason}</span>
                                {item.waitingContactName && item.waitingContactId && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            onNavigateTarget({
                                                view: 'contacts',
                                                recordId: item.waitingContactId!,
                                            })
                                        }
                                        className="inline-flex items-center gap-1 text-info-foreground hover:underline"
                                    >
                                        <UserRound className="size-3" />
                                        Waiting on {item.waitingContactName}
                                    </button>
                                )}
                                {item.followUpAt && (
                                    <span className="tabular-nums">
                                        · Follow up {formatDate(item.followUpAt)}
                                    </span>
                                )}
                            </div>
                        </div>
                        {item.blockerId && onResolveBlocker && (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2.5 text-xs"
                                disabled={busyKeys.has(`blocker:${item.blockerId}`)}
                                onClick={() =>
                                    void runAction(`blocker:${item.blockerId}`, () =>
                                        onResolveBlocker(item.blockerId),
                                    )
                                }
                            >
                                <Check className="size-3" />
                                Resolve
                            </Button>
                        )}
                    </div>
                ))}

                {waitingItems.map((task) => (
                    <button
                        key={`waiting-${task.id}`}
                        type="button"
                        onClick={() =>
                            onNavigateTarget({
                                view: 'tasks',
                                recordId: task.id,
                                projectId: task.projectId,
                            })
                        }
                        className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover/45"
                    >
                        <PauseCircle className="size-3.5 shrink-0 text-info" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium text-foreground">
                                {task.title}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                                {projectName(task.projectId)} · Waiting on external follow-up
                            </div>
                        </div>
                    </button>
                ))}

                {dueReminders.map((reminder) => (
                    <div key={`rem-${reminder.id}`} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                        <AlarmClock className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <button
                            type="button"
                            onClick={() =>
                                onNavigateTarget({
                                    view:
                                        reminder.entityType === 'project'
                                            ? 'projects'
                                            : reminder.entityType === 'contact'
                                              ? 'contacts'
                                              : reminder.entityType === 'note'
                                                ? 'notes'
                                                : 'tasks',
                                    recordId: reminder.entityId,
                                    projectId: reminder.projectId,
                                })
                            }
                            className="min-w-0 flex-1 text-left"
                        >
                            <div className="truncate text-[13px] font-medium text-foreground hover:text-primary">
                                {reminder.message || reminder.entityTitle}
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                                {reminder.entityTitle} · Due {formatDate(reminder.dueAt)}
                            </div>
                        </button>
                        {onReminderAction && (
                            <div className="flex items-center gap-1">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2.5 text-xs"
                                    disabled={busyKeys.has(`reminder:${reminder.id}`)}
                                    onClick={() =>
                                        void runAction(`reminder:${reminder.id}`, () =>
                                            onReminderAction(reminder.id, 'snooze'),
                                        )
                                    }
                                >
                                    Snooze 1h
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                    disabled={busyKeys.has(`reminder:${reminder.id}`)}
                                    onClick={() =>
                                        void runAction(`reminder:${reminder.id}`, () =>
                                            onReminderAction(reminder.id, 'dismiss'),
                                        )
                                    }
                                >
                                    Dismiss
                                </Button>
                            </div>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}
