import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import type { ActivityRecord, BackgroundJobRecord, PageResult } from '@shared/contracts';
import { PageControls } from '@/components/shared/PageControls';
import { SystemSettingsSkeleton } from '@/components/shared/PageSkeletons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { cn, formatDate, formatRelative, friendlyError } from '@/lib/utils';

const JOB_LABELS: Record<string, string> = {
    'search.rebuild': 'Search index rebuild',
    'storage.audit': 'Storage integrity audit',
    'maintenance.optimize': 'Database optimization',
    'document.extract': 'Document text extraction',
    'project.export': 'Project export',
    'project.import': 'Project import',
    'semantic.index': 'Semantic index build',
    'semantic.sync': 'Semantic vector sync',
    'ai.summarize': 'AI summary',
    'notifications.deliver': 'Reminder delivery',
};

const MAINTENANCE_ACTIONS = [
    {
        kind: 'search.rebuild',
        title: 'Search index rebuild',
        description: 'Recreate FTS5 tables across notes, tasks, contacts, and documents.',
        button: 'Rebuild search index',
    },
    {
        kind: 'storage.audit',
        title: 'Storage integrity audit',
        description: 'Verify SHA-256 object checksums for all imported files.',
        button: 'Audit document storage',
    },
    {
        kind: 'maintenance.optimize',
        title: 'Database optimization',
        description: 'Compact WAL frames and refresh SQLite query planner statistics.',
        button: 'Optimize database',
    },
] as const;

function jobStatusDot(status: BackgroundJobRecord['status']): string {
    if (status === 'succeeded') return 'bg-success';
    if (status === 'failed') return 'bg-danger';
    if (status === 'running') return 'bg-warning';
    return 'bg-muted-foreground/45';
}

export function SettingsSystemTab() {
    const [activityOffset, setActivityOffset] = useState(0);
    const [jobsOffset, setJobsOffset] = useState(0);
    const [activityPage, setActivityPage] = useState<PageResult<ActivityRecord>>({
        items: [],
        total: 0,
        limit: 30,
        offset: 0,
        hasMore: false,
    });
    const [jobsPage, setJobsPage] = useState<PageResult<BackgroundJobRecord>>({
        items: [],
        total: 0,
        limit: 25,
        offset: 0,
        hasMore: false,
    });
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(false);
    const [cancellingJobId, setCancellingJobId] = useState<string | null>(null);
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const refreshRequestRef = useRef(0);

    const refresh = useCallback(async () => {
        const requestId = ++refreshRequestRef.current;
        try {
            const [activity, jobs] = await Promise.all([
                window.devLedger.operations.listActivityPage({ limit: 30, offset: activityOffset }),
                window.devLedger.operations.listJobsPage({ limit: 25, offset: jobsOffset }),
            ]);
            if (requestId !== refreshRequestRef.current) return;
            setActivityPage(activity);
            setJobsPage(jobs);
            setError('');
        } catch (caught) {
            if (requestId !== refreshRequestRef.current) return;
            setError(friendlyError(caught, 'Workspace diagnostics could not be loaded.'));
        } finally {
            if (requestId === refreshRequestRef.current) setLoaded(true);
        }
    }, [activityOffset, jobsOffset]);

    const hasActiveJobs = jobsPage.items.some((job) => job.status === 'queued' || job.status === 'running');
    useEffect(() => {
        void refresh();
        const intervalMs = hasActiveJobs ? 3000 : 15000;
        const timer = window.setInterval(() => {
            if (document.hidden) return;
            void refresh();
        }, intervalMs);
        return () => {
            refreshRequestRef.current += 1;
            window.clearInterval(timer);
        };
    }, [refresh, hasActiveJobs]);

    async function cancelJob(jobId: string) {
        if (busy || cancellingJobId) return;
        setCancellingJobId(jobId);
        setError('');
        try {
            await window.devLedger.operations.cancelJob(jobId);
            await refresh();
        } catch (caught) {
            setError(friendlyError(caught, 'Background job could not be cancelled.'));
        } finally {
            setCancellingJobId(null);
        }
    }

    async function enqueue(kind: 'search.rebuild' | 'storage.audit' | 'maintenance.optimize') {
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await window.devLedger.operations.enqueueJob(kind);
            setNotice(
                kind === 'search.rebuild'
                    ? 'Search index rebuild queued.'
                    : kind === 'storage.audit'
                      ? 'Document storage audit queued.'
                      : 'Database optimization queued.',
            );
            await refresh();
        } catch (caught) {
            setError(friendlyError(caught, 'Maintenance job could not be started.'));
        } finally {
            setBusy(false);
        }
    }

    if (!loaded) return <SystemSettingsSkeleton />;

    return (
        <div className="space-y-6">
            {error && (
                <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {notice && (
                <Alert variant="success" role="status">
                    <CheckCircle2 className="size-4" />
                    <AlertDescription>{notice}</AlertDescription>
                </Alert>
            )}

            {/* 1. Maintenance actions */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Maintenance</p>
                    <button
                        type="button"
                        onClick={() => void refresh()}
                        className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                        <RefreshCw className="size-3" aria-hidden="true" />
                        Refresh
                    </button>
                </div>
                <div className="settings-group">
                    {MAINTENANCE_ACTIONS.map((action) => (
                        <div
                            key={action.kind}
                            className="settings-row flex-col items-stretch sm:flex-row sm:items-center"
                        >
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="settings-row-title">{action.title}</p>
                                <p className="settings-row-desc">{action.description}</p>
                            </div>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-8 shrink-0 text-xs"
                                disabled={busy}
                                onClick={() => void enqueue(action.kind)}
                            >
                                {action.button}
                            </Button>
                        </div>
                    ))}
                </div>
            </section>

            {/* 2. Background Jobs */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Background jobs</p>
                    <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {jobsPage.total}
                    </span>
                </div>
                <div className="settings-group">
                    {jobsPage.items.length ? (
                        jobsPage.items.map((job) => {
                            const percent =
                                typeof job.progress['percent'] === 'number'
                                    ? Math.max(0, Math.min(100, job.progress['percent']))
                                    : null;
                            return (
                                <div key={job.id} className="settings-row flex-col items-stretch gap-2">
                                    <div className="flex flex-wrap items-center gap-2.5">
                                        <span
                                            aria-hidden="true"
                                            className={cn(
                                                'size-1.5 shrink-0 rounded-full',
                                                jobStatusDot(job.status),
                                            )}
                                        />
                                        <span className="min-w-0 flex-1 truncate settings-row-title">
                                            {JOB_LABELS[job.kind] ?? job.kind}
                                        </span>
                                        <span className="text-[11px] capitalize text-muted-foreground">
                                            {job.status}
                                        </span>
                                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                            Attempt {job.attempts}/{job.maxAttempts}
                                        </span>
                                        {(job.status === 'queued' || job.status === 'running') && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                                disabled={busy || cancellingJobId === job.id}
                                                onClick={() => void cancelJob(job.id)}
                                            >
                                                Cancel
                                            </Button>
                                        )}
                                    </div>
                                    {percent !== null && (
                                        <Progress value={percent} className="h-1 bg-surface-subtle" />
                                    )}
                                    {job.errorMessage && (
                                        <p className="text-xs text-danger-foreground">{job.errorMessage}</p>
                                    )}
                                    <p className="text-[11px] text-muted-foreground tabular-nums">
                                        Updated {formatRelative(job.updatedAt)}
                                        {job.completedAt ? ` · Completed ${formatDate(job.completedAt)}` : ''}
                                    </p>
                                </div>
                            );
                        })
                    ) : (
                        <div className="px-4 py-5 text-center text-xs text-muted-foreground">
                            No background jobs queued.
                        </div>
                    )}
                    {jobsPage.total > jobsPage.limit && (
                        <div className="border-t border-border/70 px-4 py-2.5">
                            <PageControls
                                offset={jobsPage.offset}
                                limit={jobsPage.limit}
                                total={jobsPage.total}
                                onPageChange={setJobsOffset}
                                disabled={busy}
                            />
                        </div>
                    )}
                </div>
            </section>

            {/* 3. Activity History */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Activity history</p>
                    <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {activityPage.total}
                    </span>
                </div>
                <div className="settings-group">
                    {activityPage.items.length ? (
                        activityPage.items.map((item) => (
                            <div key={item.id} className="settings-row items-start">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                    <p className="settings-row-title font-medium">{item.summary}</p>
                                    <p className="text-[11px] capitalize text-muted-foreground">
                                        {item.entityType} · {item.eventType.replaceAll('_', ' ')}
                                    </p>
                                </div>
                                <time className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                                    {formatRelative(item.createdAt)}
                                </time>
                            </div>
                        ))
                    ) : (
                        <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                            Activity appears here as you work.
                        </div>
                    )}
                    {activityPage.total > activityPage.limit && (
                        <div className="border-t border-border/70 px-4 py-2.5">
                            <PageControls
                                offset={activityPage.offset}
                                limit={activityPage.limit}
                                total={activityPage.total}
                                onPageChange={setActivityOffset}
                                disabled={busy}
                            />
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
