import { useEffect, useState } from 'react';
import type { ActiveTimerRecord, TaskRecord } from '@shared/contracts';
import { toDateTimeLocalInput } from '@/lib/utils';

export function computeTimerElapsed(activeTimer: ActiveTimerRecord, nowMs = Date.now()) {
    const startedAtMs = Date.parse(activeTimer.startedAt);
    const endMs = activeTimer.recoveryRequired
        ? Date.parse(activeTimer.lastHeartbeatAt ?? activeTimer.startedAt)
        : nowMs;
    const elapsedMs = Number.isFinite(startedAtMs) ? Math.max(0, endMs - startedAtMs) : 0;
    const elapsedHours = elapsedMs / 3_600_000;
    const crossedLocalDay = Boolean(
        Number.isFinite(startedAtMs) &&
        new Date(startedAtMs).toDateString() !== new Date(endMs).toDateString(),
    );
    const elapsedLabel = `${String(Math.floor(elapsedMs / 3_600_000)).padStart(2, '0')}:${String(Math.floor((elapsedMs % 3_600_000) / 60_000)).padStart(2, '0')}:${String(Math.floor((elapsedMs % 60_000) / 1_000)).padStart(2, '0')}`;
    return { elapsedHours, crossedLocalDay, elapsedLabel };
}

export function useTaskTimerClock(activeTimer: ActiveTimerRecord | null, pageTasks: TaskRecord[]) {
    const [recoveryEndAt, setRecoveryEndAt] = useState(() => toDateTimeLocalInput(new Date()));
    const [fetchedTimerTitle, setFetchedTimerTitle] = useState('');

    const activeTaskId = activeTimer?.taskId ?? null;
    const recoveryRequired = Boolean(activeTimer?.recoveryRequired);

    useEffect(() => {
        if (recoveryRequired) setRecoveryEndAt(toDateTimeLocalInput(new Date()));
    }, [activeTaskId, recoveryRequired]);

    const visibleTimerTitle = activeTaskId ? pageTasks.find((t) => t.id === activeTaskId)?.title : undefined;

    useEffect(() => {
        if (!activeTaskId) {
            setFetchedTimerTitle('');
            return;
        }
        if (visibleTimerTitle) {
            setFetchedTimerTitle(visibleTimerTitle);
            return;
        }
        setFetchedTimerTitle('');
        let active = true;
        void window.devLedger.tasks
            .getTitles([activeTaskId])
            .then((titles) => {
                if (!active) return;
                const foundTitle = titles[activeTaskId];
                if (foundTitle) setFetchedTimerTitle(foundTitle);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [activeTaskId, visibleTimerTitle]);

    return {
        recoveryEndAt,
        setRecoveryEndAt,
        timerTitle: visibleTimerTitle ?? (fetchedTimerTitle || 'Focus task'),
    };
}
