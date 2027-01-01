import { useEffect, useState } from 'react';
import { Square } from 'lucide-react';
import type { ActiveTimerRecord } from '@shared/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn, toDateTimeLocalInput } from '@/lib/utils';
import { computeTimerElapsed } from './useTaskTimerClock';

interface TaskActiveTimerBannerProps {
    activeTimer: ActiveTimerRecord;
    timerTitle: string;
    recoveryEndAt: string;
    onRecoveryEndAtChange: (next: string) => void;
    onInspectTask: (taskId: string) => void;
    onStopTimer: (taskId: string) => Promise<void>;
    onRecoverTimer: (action: 'resume' | 'stop' | 'discard') => Promise<void>;
}

export function TaskActiveTimerBanner({
    activeTimer,
    timerTitle,
    recoveryEndAt,
    onRecoveryEndAtChange,
    onInspectTask,
    onStopTimer,
    onRecoverTimer,
}: TaskActiveTimerBannerProps) {
    // Isolate the 1-second tick inside the banner so TasksPage and all task rows stay idle.
    const [clockNow, setClockNow] = useState(() => Date.now());
    useEffect(() => {
        if (activeTimer.recoveryRequired) return;
        const id = window.setInterval(() => setClockNow(Date.now()), 1000);
        return () => window.clearInterval(id);
    }, [activeTimer.taskId, activeTimer.startedAt, activeTimer.recoveryRequired]);

    const { elapsedLabel, elapsedHours, crossedLocalDay } = computeTimerElapsed(activeTimer, clockNow);
    const needsWarning = activeTimer.recoveryRequired || elapsedHours >= 8 || crossedLocalDay;
    return (
        <>
            <div className={cn('settings-group task-timer', needsWarning && 'border-warning/35')}>
                <div className="settings-row py-2.5">
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span
                            aria-hidden="true"
                            className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                needsWarning ? 'bg-warning' : 'bg-success',
                            )}
                        />
                        <div className="min-w-0 flex-1">
                            <button
                                type="button"
                                onClick={() => onInspectTask(activeTimer.taskId)}
                                className="truncate text-left text-[13px] font-medium text-foreground hover:text-primary hover:underline"
                            >
                                <span className="font-normal text-muted-foreground">
                                    {activeTimer.recoveryRequired ? 'Interrupted timer' : 'Timer running'}{' '}
                                    ·{' '}
                                </span>
                                {timerTitle}
                            </button>
                            <p className="font-mono text-[12px] font-medium text-foreground tabular-nums">
                                {elapsedLabel}
                            </p>
                        </div>
                    </div>
                    <Button
                        size="sm"
                        variant="outline"
                        className="h-7 shrink-0 gap-1.5 px-2.5 text-xs"
                        disabled={activeTimer.recoveryRequired}
                        onClick={() => void onStopTimer(activeTimer.taskId)}
                    >
                        <Square className="size-3" aria-hidden="true" />
                        Stop timer
                    </Button>
                </div>
            </div>
            {activeTimer.recoveryRequired && (
                <Alert className="border-warning/25 bg-warning-subtle/50">
                    <AlertDescription className="space-y-3 text-xs">
                        <p className="font-medium text-warning-foreground">
                            Confirm interrupted work session
                        </p>
                        <Input
                            type="datetime-local"
                            value={recoveryEndAt}
                            onChange={(e) => onRecoveryEndAtChange(e.target.value)}
                            max={toDateTimeLocalInput(new Date())}
                            min={toDateTimeLocalInput(new Date(activeTimer.startedAt))}
                            className="h-8 max-w-xs text-xs"
                        />
                        <div className="flex gap-2">
                            <Button
                                size="sm"
                                className="h-8 text-xs"
                                onClick={() => void onRecoverTimer('stop')}
                                disabled={!recoveryEndAt}
                            >
                                Save confirmed time
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs"
                                onClick={() => void onRecoverTimer('resume')}
                            >
                                Continue from now
                            </Button>
                            <Button
                                size="sm"
                                variant="ghost"
                                className="h-8 text-xs text-danger-foreground"
                                onClick={() => void onRecoverTimer('discard')}
                            >
                                Discard
                            </Button>
                        </div>
                    </AlertDescription>
                </Alert>
            )}
        </>
    );
}
