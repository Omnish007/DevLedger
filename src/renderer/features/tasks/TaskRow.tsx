import { useRef } from 'react';
import {
    AlertCircle,
    CalendarClock,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    Circle,
    CircleDot,
    GitBranch,
    Link2,
    PauseCircle,
    Pencil,
    Play,
    Square,
    Trash2,
    UserRound,
    XCircle,
} from 'lucide-react';
import type {
    ActiveTimerRecord,
    TaskRecord,
    TaskRelationSummary,
    TaskStatus,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatDate } from '@/lib/utils';
import { statuses } from './task-form-schema';
import { TASK_PRIORITY_TONE, TASK_STATUS_DOT } from './task-metadata';

interface TaskRowProps {
    task: TaskRecord;
    depth: number;
    hasChildren: boolean;
    contextOnly: boolean;
    collapsed: boolean;
    projectName: string;
    activeTimer: ActiveTimerRecord | null;
    relations?: TaskRelationSummary | undefined;
    busy: boolean;
    selected?: boolean | undefined;
    onToggleSelect?: ((id: string, shiftKey: boolean) => void) | undefined;
    onToggleCollapse: (id: string) => void;
    onInspect: (id: string) => void;
    onStatusChange: (id: string, status: TaskStatus) => void;
    onEdit: (task: TaskRecord) => void;
    onStartTimer: (id: string) => void;
    onStopTimer: (id: string) => void;
    onDelete: (task: TaskRecord) => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}

export function TaskRow({
    task,
    depth,
    hasChildren,
    contextOnly,
    collapsed,
    projectName,
    activeTimer,
    relations,
    busy,
    selected = false,
    onToggleSelect,
    onToggleCollapse,
    onInspect,
    onStatusChange,
    onEdit,
    onStartTimer,
    onStopTimer,
    onDelete,
    onNavigateTarget,
}: TaskRowProps) {
    const shiftKeyRef = useRef(false);
    const isCompleted = task.status === 'completed';
    const isRunning = activeTimer?.taskId === task.id;
    const rawDue = task.dueDate ?? task.dueAt;
    const dueMs = rawDue ? Date.parse(rawDue.length === 10 ? `${rawDue}T23:59:59` : rawDue) : NaN;
    const overdue =
        !isCompleted && task.status !== 'cancelled' && Number.isFinite(dueMs) && dueMs < Date.now();
    const hasMetaLine = Boolean(
        task.description ||
        task.estimateMinutes !== null ||
        task.parentId ||
        relations?.activeBlockerReason ||
        relations?.waitingContactName ||
        (relations?.dependsOnOpen ?? 0) > 0 ||
        (relations?.blocksCount ?? 0) > 0 ||
        (relations?.linkCount ?? 0) > 0,
    );

    return (
        <div
            className={`task-row group grid h-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border/65 px-3 transition-colors hover:bg-surface-hover/35 @[680px]:grid-cols-[minmax(180px,1.5fr)_116px_132px_78px_98px_98px] @[680px]:gap-2.5 @[680px]:px-4 ${contextOnly ? 'bg-surface-subtle/35 opacity-80' : ''} ${isRunning ? 'bg-primary/[0.04]' : ''}`}
        >
            <div className="flex min-w-0 items-center gap-2">
                {onToggleSelect && (
                    <Checkbox
                        checked={selected}
                        aria-label={`Select task ${task.title}`}
                        className="shrink-0"
                        onClick={(event) => {
                            shiftKeyRef.current = event.shiftKey;
                            event.stopPropagation();
                        }}
                        onCheckedChange={() => {
                            const withShift = shiftKeyRef.current;
                            shiftKeyRef.current = false;
                            onToggleSelect(task.id, withShift);
                        }}
                    />
                )}
                {depth > 0 && (
                    <span
                        className="h-4 shrink-0 border-l border-border/70"
                        style={{ width: `${Math.min(depth, 5) * 14}px` }}
                        aria-hidden="true"
                    />
                )}
                <button
                    type="button"
                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    aria-label={isCompleted ? 'Reopen task' : 'Complete task'}
                    onClick={() => onStatusChange(task.id, isCompleted ? 'not_started' : 'completed')}
                >
                    {isCompleted ? (
                        <CheckCircle2 className="size-4 text-success" />
                    ) : task.status === 'blocked' ? (
                        <AlertCircle className="size-4 text-warning" />
                    ) : task.status === 'in_progress' ? (
                        <CircleDot className="size-4 text-primary" />
                    ) : task.status === 'waiting' ? (
                        <PauseCircle className="size-4 text-info" />
                    ) : task.status === 'cancelled' ? (
                        <XCircle className="size-4 text-muted-foreground/60" />
                    ) : (
                        <Circle className="size-4" />
                    )}
                </button>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => onInspect(task.id)}
                            className={`inline-flex min-h-6 max-w-full cursor-pointer items-center truncate rounded-sm text-left text-[13.5px] font-medium transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${isCompleted ? 'text-muted-foreground line-through' : 'text-foreground'}`}
                        >
                            {task.title}
                        </button>
                        {hasChildren && (
                            <button
                                type="button"
                                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${task.title}`}
                                title={collapsed ? 'Show subtasks' : 'Hide subtasks'}
                                onClick={() => onToggleCollapse(task.id)}
                            >
                                {collapsed ? (
                                    <ChevronRight className="size-3.5" />
                                ) : (
                                    <ChevronDown className="size-3.5" />
                                )}
                            </button>
                        )}
                        {isRunning && (
                            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-info-foreground">
                                <span aria-hidden="true" className="size-1.5 rounded-full bg-info" />
                                Running
                            </span>
                        )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 overflow-hidden text-[11.5px] text-muted-foreground">
                        {relations?.waitingContactName ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-info-foreground">
                                <UserRound className="size-3" />
                                Waiting: {relations.waitingContactName}
                            </span>
                        ) : relations?.activeBlockerReason ? (
                            <span className="inline-flex max-w-[220px] shrink-0 items-center gap-1 truncate text-warning-foreground">
                                <span
                                    aria-hidden="true"
                                    className="size-1.5 shrink-0 rounded-full bg-warning"
                                />
                                Blocked: {relations.activeBlockerReason}
                            </span>
                        ) : null}
                        {(relations?.dependsOnOpen ?? 0) > 0 && (
                            <span className="inline-flex max-w-[180px] shrink-0 items-center gap-1">
                                <GitBranch className="size-3 shrink-0 opacity-75" />
                                <span className="truncate">
                                    {relations!.dependsOnOpen === 1 && relations!.firstPrereqTitle
                                        ? `After ${relations!.firstPrereqTitle}`
                                        : `${relations!.dependsOnOpen} prerequisites`}
                                </span>
                            </span>
                        )}
                        {(relations?.blocksCount ?? 0) > 0 && (
                            <span className="shrink-0 tabular-nums">Unlocks {relations!.blocksCount}</span>
                        )}
                        {(relations?.linkCount ?? 0) > 0 && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
                                <Link2 className="size-3 opacity-75" />
                                {relations!.linkCount}
                            </span>
                        )}
                        {task.description && <span className="min-w-0 truncate">{task.description}</span>}
                        {task.parentId && <span className="shrink-0">Subtask</span>}
                        {task.estimateMinutes !== null && (
                            <span className="shrink-0 font-mono text-[11px] tabular-nums">
                                {task.estimateMinutes}m
                            </span>
                        )}
                        <span className="shrink-0 capitalize @[680px]:hidden">
                            {hasMetaLine ? '· ' : ''}
                            {projectName} · {task.status.replaceAll('_', ' ')}
                        </span>
                    </div>
                </div>
            </div>

            <div className="hidden min-w-0 @[680px]:block">
                {task.projectId ? (
                    <button
                        type="button"
                        onClick={() => onNavigateTarget({ view: 'projects', recordId: task.projectId! })}
                        className="inline-flex min-h-6 max-w-full cursor-pointer items-center truncate rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        <span className="truncate">{projectName}</span>
                    </button>
                ) : (
                    <span className="truncate text-xs text-muted-foreground/65">No project</span>
                )}
            </div>

            <div className="task-status-cell hidden @[680px]:block">
                <Select value={task.status} onValueChange={(v) => onStatusChange(task.id, v as TaskStatus)}>
                    <SelectTrigger
                        aria-label={`Status for ${task.title}`}
                        size="sm"
                        className="h-7 w-full whitespace-nowrap border-transparent bg-transparent px-2 text-xs font-medium shadow-none hover:border-border/75 hover:bg-surface-subtle/60 focus:border-border"
                    >
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {statuses.map((s) => (
                            <SelectItem key={s.value} value={s.value}>
                                <span className="inline-flex items-center gap-2 whitespace-nowrap">
                                    <span
                                        className={`size-1.5 shrink-0 rounded-full ${TASK_STATUS_DOT[s.value]}`}
                                    />
                                    {s.label}
                                </span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            <div className="task-priority-cell hidden items-center gap-1.5 text-xs capitalize @[680px]:flex">
                <span
                    className={`size-1.5 rounded-full ${TASK_PRIORITY_TONE[task.priority]}`}
                    aria-hidden="true"
                />
                <span
                    className={
                        task.priority === 'urgent'
                            ? 'font-medium text-danger-foreground'
                            : 'text-muted-foreground'
                    }
                >
                    {task.priority}
                </span>
            </div>

            <div
                className={`task-due-cell hidden items-center gap-1.5 text-[11.5px] tabular-nums @[680px]:flex ${overdue ? 'font-medium text-danger-foreground' : 'text-muted-foreground'}`}
            >
                {rawDue ? (
                    <>
                        <CalendarClock className="size-3 shrink-0 opacity-75" />
                        <span>{formatDate(rawDue)}</span>
                    </>
                ) : (
                    <span className="opacity-45">—</span>
                )}
            </div>

            <div className="flex items-center justify-end gap-0.5">
                <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground opacity-65 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                    aria-label={`Edit ${task.title}`}
                    onClick={() => onEdit(task)}
                >
                    <Pencil className="size-3.5" />
                </Button>
                {isRunning ? (
                    <Button
                        size="icon"
                        variant="secondary"
                        className="size-7"
                        aria-label={`Stop timer for ${task.title}`}
                        title="Stop timer"
                        disabled={busy}
                        onClick={() => onStopTimer(task.id)}
                    >
                        <Square className="size-3" />
                    </Button>
                ) : (
                    <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground opacity-65 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                        aria-label={`Start timer for ${task.title}`}
                        title="Start timer"
                        disabled={
                            busy || Boolean(activeTimer) || ['completed', 'cancelled'].includes(task.status)
                        }
                        onClick={() => onStartTimer(task.id)}
                    >
                        <Play className="size-3.5" />
                    </Button>
                )}
                <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-muted-foreground opacity-65 transition-opacity hover:text-danger-foreground focus-visible:opacity-100 group-hover:opacity-100"
                    aria-label={`Move ${task.title} to trash`}
                    disabled={busy}
                    onClick={() => onDelete(task)}
                >
                    <Trash2 className="size-3.5" />
                </Button>
            </div>
        </div>
    );
}
