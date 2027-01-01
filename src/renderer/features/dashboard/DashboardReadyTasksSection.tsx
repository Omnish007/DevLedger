import { useState } from 'react';
import { ArrowUpRight, CheckCircle2, Circle, Play } from 'lucide-react';
import type { TaskRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { DashboardRowsSkeleton } from '@/components/shared/PageSkeletons';
import { Button } from '@/components/ui/button';
import { cn, formatRelative } from '@/lib/utils';

interface DashboardReadyTasksSectionProps {
    loading: boolean;
    readyTasks: TaskRecord[];
    hasActiveTimer: boolean;
    projectName: (projectId: string | null) => string;
    onOpenTasks: () => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    onCompleteTask?: ((taskId: string) => Promise<void>) | undefined;
    onStartTimer?: ((taskId: string) => Promise<void>) | undefined;
}

export function DashboardReadyTasksSection({
    loading,
    readyTasks,
    hasActiveTimer,
    projectName,
    onOpenTasks,
    onNavigateTarget,
    onCompleteTask,
    onStartTimer,
}: DashboardReadyTasksSectionProps) {
    const [busyTaskIds, setBusyTaskIds] = useState<Set<string>>(() => new Set());
    const [startingTimer, setStartingTimer] = useState(false);

    async function runRowAction(taskId: string, startsTimer: boolean, fn: () => Promise<void>) {
        if (busyTaskIds.has(taskId) || (startsTimer && startingTimer)) return;
        setBusyTaskIds((prev) => new Set(prev).add(taskId));
        if (startsTimer) setStartingTimer(true);
        try {
            await fn();
        } catch {
            /* Action errors are surfaced by the route caller. */
        } finally {
            setBusyTaskIds((prev) => {
                const next = new Set(prev);
                next.delete(taskId);
                return next;
            });
            if (startsTimer) setStartingTimer(false);
        }
    }

    return (
        <section>
            <div className="flex items-center justify-between pr-0.5">
                <div className="flex items-center gap-2">
                    <h2 className="settings-group-label mb-0 pb-1.5">Up next</h2>
                    {readyTasks.length > 0 && (
                        <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                            {readyTasks.length}
                        </span>
                    )}
                </div>
                <button
                    type="button"
                    onClick={onOpenTasks}
                    className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    All tasks <ArrowUpRight className="size-3" />
                </button>
            </div>

            <div className="settings-group">
                {loading ? (
                    <DashboardRowsSkeleton count={4} />
                ) : readyTasks.length ? (
                    <div className="divide-y divide-border/65">
                        {readyTasks.map((task) => {
                            const priorityDot =
                                task.priority === 'urgent'
                                    ? 'bg-danger'
                                    : task.priority === 'high'
                                      ? 'bg-warning'
                                      : null;
                            return (
                                <div
                                    key={task.id}
                                    className="group flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-surface-hover/45"
                                >
                                    {onCompleteTask ? (
                                        <button
                                            type="button"
                                            aria-label={`Complete ${task.title}`}
                                            disabled={busyTaskIds.has(task.id)}
                                            onClick={() =>
                                                void runRowAction(task.id, false, () =>
                                                    onCompleteTask(task.id),
                                                )
                                            }
                                            className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-colors hover:bg-success-subtle hover:text-success-foreground"
                                        >
                                            <Circle className="size-3.5" />
                                        </button>
                                    ) : (
                                        <span
                                            className={cn(
                                                'size-1.5 shrink-0 rounded-full',
                                                priorityDot ?? 'bg-muted-foreground/40',
                                            )}
                                            aria-hidden="true"
                                        />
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
                                        <div className="flex items-center gap-2">
                                            <span className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
                                                {task.title}
                                            </span>
                                            {task.status === 'in_progress' && (
                                                <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-info-foreground">
                                                    <span
                                                        aria-hidden="true"
                                                        className="size-1.5 rounded-full bg-info"
                                                    />
                                                    In progress
                                                </span>
                                            )}
                                        </div>
                                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                            <span className="truncate">{projectName(task.projectId)}</span>
                                            {(task.dueDate || task.dueAt) && (
                                                <>
                                                    <span>·</span>
                                                    <span className="tabular-nums">
                                                        {formatRelative(task.dueDate ?? task.dueAt!)}
                                                    </span>
                                                </>
                                            )}
                                            {task.estimateMinutes !== null && (
                                                <>
                                                    <span>·</span>
                                                    <span className="tabular-nums">
                                                        {task.estimateMinutes}m
                                                    </span>
                                                </>
                                            )}
                                        </div>
                                    </button>
                                    {priorityDot && (
                                        <span className="hidden shrink-0 items-center gap-1 text-[11px] capitalize text-muted-foreground sm:inline-flex">
                                            <span
                                                aria-hidden="true"
                                                className={cn('size-1.5 rounded-full', priorityDot)}
                                            />
                                            {task.priority}
                                        </span>
                                    )}
                                    {onStartTimer && !hasActiveTimer && (
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="size-7 shrink-0 text-muted-foreground opacity-70 hover:text-foreground group-hover:opacity-100"
                                            aria-label={`Start timer for ${task.title}`}
                                            disabled={busyTaskIds.has(task.id) || startingTimer}
                                            onClick={() =>
                                                void runRowAction(task.id, true, () => onStartTimer(task.id))
                                            }
                                        >
                                            <Play className="size-3.5" />
                                        </Button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                ) : (
                    <div className="flex flex-col items-center justify-center px-6 py-8 text-center text-xs text-muted-foreground">
                        <CheckCircle2 className="mb-1.5 size-4 opacity-60" />
                        <p className="font-medium text-foreground">No unblocked tasks queued</p>
                        <p className="mt-0.5">Create a task or resolve a blocker to keep moving.</p>
                        <Button
                            className="mt-3 h-7 text-xs"
                            size="sm"
                            variant="outline"
                            onClick={onOpenTasks}
                        >
                            View tasks
                        </Button>
                    </div>
                )}
            </div>
        </section>
    );
}
