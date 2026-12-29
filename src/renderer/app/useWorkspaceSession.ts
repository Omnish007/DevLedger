import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type {
    ActiveTimerRecord,
    AppMetadata,
    DashboardSummary,
    NoteRecord,
    ProjectRecord,
    SearchResult,
    VaultStatus,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import type { ViewId } from '@/components/shared/AppShell';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { targetFromRecord } from '@/lib/navigation';
import { friendlyError } from '@/lib/utils';

function sameNavTarget(a: WorkspaceNavigationTarget, b: WorkspaceNavigationTarget): boolean {
    return (
        a.view === b.view &&
        (a.recordId ?? undefined) === (b.recordId ?? undefined) &&
        (a.projectId ?? null) === (b.projectId ?? null) &&
        (a.tag ?? undefined) === (b.tag ?? undefined) &&
        (a.settingsSection ?? undefined) === (b.settingsSection ?? undefined)
    );
}

export function useWorkspaceSession(captureWindow: boolean) {
    const [navTarget, setNavTarget] = useState<WorkspaceNavigationTarget>({ view: 'dashboard' });
    const navTargetRef = useRef<WorkspaceNavigationTarget>(navTarget);
    navTargetRef.current = navTarget;
    const [navHistory, setNavHistory] = useState<WorkspaceNavigationTarget[]>([]);
    const activeView = navTarget.view;

    const updateNavTarget = useCallback((next: WorkspaceNavigationTarget) => {
        navTargetRef.current = next;
        setNavTarget(next);
    }, []);

    const [metadata, setMetadata] = useState<AppMetadata | null>(null);
    const [projects, setProjects] = useState<ProjectRecord[]>([]);
    const [notes, setNotes] = useState<NoteRecord[]>([]);
    const [vaultStatus, setVaultStatus] = useState<VaultStatus>({ configured: false, unlocked: false });
    const [summary, setSummary] = useState<DashboardSummary | null>(null);
    const [activeTimer, setActiveTimer] = useState<ActiveTimerRecord | null>(null);
    const [settings, setSettings] = useState<Record<string, unknown>>({});
    const systemPrefersDark = useMediaQuery('(prefers-color-scheme: dark)');
    const [loading, setLoading] = useState(true);
    const [viewLoading, setViewLoading] = useState(false);
    const [fatalError, setFatalError] = useState('');

    const notesFlushRef = useRef<(() => Promise<boolean>) | null>(null);
    const metadataRef = useRef<AppMetadata | null>(metadata);
    metadataRef.current = metadata;
    const viewRequestRef = useRef(0);
    const refreshRequestRef = useRef(0);
    const dashboardSummaryPrefetched = useRef(false);

    const loadViewData = useCallback(
        async (
            view: ViewId,
            isCurrent: () => boolean = () => true,
            options?: { skipSummaryFetch?: boolean },
        ) => {
            switch (view) {
                case 'dashboard': {
                    const usePrefetched = dashboardSummaryPrefetched.current;
                    dashboardSummaryPrefetched.current = false;
                    const skipSummary = usePrefetched || options?.skipSummaryFetch === true;
                    const [dashboard, projectPage] = await Promise.all([
                        skipSummary ? Promise.resolve(null) : window.devLedger.dashboard.getSummary(),
                        window.devLedger.projects.listPage({ limit: 6, offset: 0 }),
                    ]);
                    if (!isCurrent()) return;
                    if (dashboard) setSummary(dashboard);
                    setProjects(projectPage.items);
                    break;
                }
                case 'tasks': {
                    if (!isCurrent()) return;
                    setProjects([]);
                    const timer = await window.devLedger.tasks.getActiveTimer();
                    if (!isCurrent()) return;
                    setActiveTimer(timer);
                    break;
                }
                case 'documents': {
                    if (!isCurrent()) return;
                    setProjects([]);
                    const vault = await window.devLedger.vault.status();
                    if (!isCurrent()) return;
                    setVaultStatus(vault);
                    break;
                }
                case 'settings': {
                    const [meta, settingRows, vault] = await Promise.all([
                        metadataRef.current
                            ? Promise.resolve(metadataRef.current)
                            : window.devLedger.app.getMetadata(),
                        window.devLedger.settings.getAll(),
                        window.devLedger.vault.status(),
                    ]);
                    if (!isCurrent()) return;
                    if (!metadataRef.current) setMetadata(meta);
                    setSettings(settingRows);
                    setVaultStatus(vault);
                    break;
                }
                default:
                    if (!isCurrent()) return;
                    setProjects([]);
                    setNotes([]);
                    break;
            }
        },
        [],
    );

    const refreshAll = useCallback(async () => {
        const viewRequestId = viewRequestRef.current;
        const refreshId = ++refreshRequestRef.current;
        const [dashboard, timer] = await Promise.all([
            window.devLedger.dashboard.getSummary(),
            window.devLedger.tasks.getActiveTimer(),
        ]);
        if (refreshId !== refreshRequestRef.current) return;
        setSummary(dashboard);
        setActiveTimer(timer);
        if (
            (activeView === 'dashboard' || activeView === 'settings') &&
            viewRequestId === viewRequestRef.current
        ) {
            await loadViewData(
                activeView,
                () => viewRequestRef.current === viewRequestId && refreshRequestRef.current === refreshId,
                { skipSummaryFetch: true },
            );
        }
    }, [activeView, loadViewData]);

    useEffect(() => {
        let mounted = true;
        if (captureWindow) {
            const syncCaptureSettings = () => {
                void window.devLedger.settings
                    .getAll()
                    .then((settingRows) => {
                        if (mounted) setSettings(settingRows);
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        if (mounted) setLoading(false);
                    });
            };
            syncCaptureSettings();
            window.addEventListener('focus', syncCaptureSettings);
            return () => {
                mounted = false;
                window.removeEventListener('focus', syncCaptureSettings);
            };
        }
        void Promise.all([
            window.devLedger.app.getMetadata(),
            window.devLedger.dashboard.getSummary(),
            window.devLedger.tasks.getActiveTimer(),
            window.devLedger.settings.getAll(),
            window.devLedger.vault.status(),
        ])
            .then(([meta, dashboard, timer, settingRows, vault]) => {
                if (!mounted) return;
                setMetadata(meta);
                setSummary(dashboard);
                dashboardSummaryPrefetched.current = true;
                setActiveTimer(timer);
                setSettings(settingRows);
                setVaultStatus(vault);
            })
            .catch((error: unknown) => {
                if (mounted) setFatalError(friendlyError(error, 'Application data could not be loaded.'));
            })
            .finally(() => {
                if (mounted) setLoading(false);
            });
        return () => {
            mounted = false;
        };
    }, [captureWindow]);

    useEffect(() => {
        if (loading || captureWindow) return;
        const hasAsyncViewWork =
            activeView === 'dashboard' ||
            activeView === 'tasks' ||
            activeView === 'documents' ||
            activeView === 'settings';
        const requestId = ++viewRequestRef.current;
        if (hasAsyncViewWork) {
            setViewLoading(true);
        } else {
            setViewLoading(false);
        }
        void loadViewData(activeView, () => viewRequestRef.current === requestId)
            .catch((error: unknown) => {
                if (requestId === viewRequestRef.current)
                    toast.error(friendlyError(error, 'This workspace view could not be loaded.'));
            })
            .finally(() => {
                if (requestId === viewRequestRef.current) setViewLoading(false);
            });
        return () => {
            viewRequestRef.current += 1;
        };
    }, [activeView, captureWindow, loadViewData, loading]);

    useEffect(() => {
        if (captureWindow) return;
        const offAutoLock = window.devLedger.vault.onAutoLock(() => {
            setVaultStatus({ configured: true, unlocked: false });
            toast.message('Protected content vault locked after inactivity.');
        });
        const offMutated = window.devLedger.events.onWorkspaceMutated((topics) => {
            if (topics.includes('vault')) {
                void window.devLedger.vault
                    .status()
                    .then((status) => setVaultStatus(status))
                    .catch(() => undefined);
            }
            if (topics.includes('settings')) {
                void window.devLedger.settings
                    .getAll()
                    .then((rows) => setSettings(rows))
                    .catch(() => undefined);
            }
            if (
                topics.some((topic) =>
                    ['timer', 'task', 'project', 'note', 'document', 'contact', 'trash'].includes(topic),
                )
            ) {
                void refreshAll().catch(() => undefined);
            }
        });
        return () => {
            offAutoLock();
            offMutated();
        };
    }, [captureWindow, refreshAll]);

    const theme = settings['theme'];
    const isDarkTheme = theme === 'dark' || (theme !== 'light' && systemPrefersDark);
    useEffect(() => {
        document.documentElement.classList.toggle('dark', isDarkTheme);
    }, [isDarkTheme]);

    async function navigateToTarget(next: WorkspaceNavigationTarget, pushHistory = true) {
        const current = navTargetRef.current;
        if (
            current.view === 'notes' &&
            next.view !== 'notes' &&
            notesFlushRef.current &&
            !(await notesFlushRef.current())
        )
            return;
        if (sameNavTarget(next, navTargetRef.current)) return;
        if (pushHistory) {
            const snapshot = navTargetRef.current;
            setNavHistory((prev) => [...prev.slice(-19), snapshot]);
        }
        updateNavTarget(next);
    }

    async function handleGoBack() {
        const previous = navHistory.at(-1);
        if (!previous) return;
        if (
            navTargetRef.current.view === 'notes' &&
            previous.view !== 'notes' &&
            notesFlushRef.current &&
            !(await notesFlushRef.current())
        )
            return;
        setNavHistory((prev) => prev.slice(0, -1));
        updateNavTarget(previous);
    }

    async function openCapture() {
        try {
            if (
                navTargetRef.current.view === 'notes' &&
                notesFlushRef.current &&
                !(await notesFlushRef.current())
            )
                return;
            await window.devLedger.capture.open();
        } catch (error) {
            toast.error(friendlyError(error, 'Quick capture could not be opened.'));
        }
    }

    async function importProject() {
        try {
            const result = await window.devLedger.projects.import();
            if (!result) return;
            await refreshAll();
            toast.success(
                `Imported ${result.projectName}. ${result.lockedNotesSkipped} protected note(s) skipped because their vault key is not transferred.`,
            );
        } catch (error) {
            toast.error(friendlyError(error, 'The project archive could not be imported.'));
        }
    }

    async function openSearchResult(result: SearchResult) {
        if (result.type === 'document') {
            try {
                await window.devLedger.documents.open(result.id);
            } catch (e) {
                toast.error(friendlyError(e, 'Document could not be opened.'));
            }
            return;
        }
        await navigateToTarget(targetFromRecord(result.type, result.id, result.projectId));
    }

    return {
        navTarget,
        setNavTarget: updateNavTarget,
        navHistory,
        activeView,
        metadata,
        projects,
        notes,
        setNotes,
        vaultStatus,
        setVaultStatus,
        summary,
        activeTimer,
        setActiveTimer,
        settings,
        setSettings,
        isDarkTheme,
        loading,
        viewLoading,
        fatalError,
        notesFlushRef,
        refreshAll,
        navigateToTarget,
        handleGoBack,
        openCapture,
        importProject,
        openSearchResult,
    };
}
