import { useState } from 'react';
import { Square } from 'lucide-react';
import type { DashboardActiveTimerDetail, WorkspaceNavigationTarget } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { formatRelative } from '@/lib/utils';

interface DashboardActiveTimerBannerProps {
    timerDetail: DashboardActiveTimerDetail;
    projectName: string;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    onStopTimer?: ((taskId: string) => Promise<void>) | undefined;
}

export function DashboardActiveTimerBanner({
    timerDetail,
    projectName,
    onNavigateTarget,
    onStopTimer,
}: DashboardActiveTimerBannerProps) {
    const [stopping, setStopping] = useState(false);

    async function handleStop() {
        if (!onStopTimer || stopping) return;
        setStopping(true);
        try {
            await onStopTimer(timerDetail.taskId);
        } catch {
            /* Action errors are surfaced by the route caller. */
        } finally {
            setStopping(false);
        }
    }

    return (
        <div className="settings-group">
            <div className="settings-row py-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                        aria-hidden="true"
                        className={
                            timerDetail.recoveryRequired
                                ? 'size-1.5 shrink-0 rounded-full bg-warning'
                                : 'size-1.5 shrink-0 rounded-full bg-success'
                        }
                    />
                    <div className="min-w-0">
                        <p className="truncate text-[13px] text-foreground">
                            <span className="text-muted-foreground">
                                {timerDetail.recoveryRequired ? 'Timer needs review' : 'Focusing'} ·{' '}
                            </span>
                            <button
                                type="button"
                                className="font-medium text-foreground hover:text-primary hover:underline"
                                onClick={() =>
                                    onNavigateTarget({
                                        view: 'tasks',
                                        recordId: timerDetail.taskId,
                                        projectId: timerDetail.projectId,
                                    })
                                }
                            >
                                {timerDetail.taskTitle}
                            </button>
                        </p>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                            Started {formatRelative(timerDetail.startedAt)} · {projectName}
                        </p>
                    </div>
                </div>
                {!timerDetail.recoveryRequired && onStopTimer && (
                    <Button
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
                        disabled={stopping}
                        onClick={() => void handleStop()}
                    >
                        <Square className="size-3" aria-hidden="true" />
                        Stop timer
                    </Button>
                )}
            </div>
        </div>
    );
}
