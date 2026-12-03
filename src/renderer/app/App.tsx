import { Suspense, lazy, useCallback } from 'react';
import { toast } from 'sonner';
import { AppShell } from '@/components/shared/AppShell';
import { Sonner } from '@/components/ui/sonner';
import { friendlyError } from '@/lib/utils';
import { FatalStartupError, RouteFallback } from './RouteFallback';
import { useAppNotifications } from './useAppNotifications';
import { useWorkspaceSession } from './useWorkspaceSession';
import { WorkspaceRoutes } from './WorkspaceRoutes';

const QuickCapturePage = lazy(() =>
    import('@/features/capture/QuickCapturePage').then((m) => ({ default: m.QuickCapturePage })),
);

export function App() {
    const captureWindow = new URLSearchParams(window.location.search).get('capture') === '1';
    const session = useWorkspaceSession(captureWindow);

    useAppNotifications({
        captureWindow,
        loading: session.loading,
        settings: session.settings,
        onNavigateTarget: (target) => session.navigateToTarget(target),
    });

    const { notesFlushRef } = session;
    const registerNotesFlush = useCallback(
        (flush: (() => Promise<boolean>) | null) => {
            notesFlushRef.current = flush;
        },
        [notesFlushRef],
    );

    if (captureWindow) {
        return (
            <Suspense fallback={<RouteFallback />}>
                <QuickCapturePage
                    onSave={async (input) => {
                        await window.devLedger.capture.save(input);
                    }}
                    onSaveTask={async (input) => {
                        await window.devLedger.capture.saveTask(input);
                    }}
                />
                <Sonner position="bottom-right" theme={session.isDarkTheme ? 'dark' : 'light'} />
            </Suspense>
        );
    }

    if (session.fatalError) {
        return <FatalStartupError message={session.fatalError} />;
    }

    return (
        <AppShell
            activeView={session.activeView}
            canGoBack={session.navHistory.length > 0}
            onGoBack={() => void session.handleGoBack()}
            onNavigate={(view) => void session.navigateToTarget({ view })}
            onNavigateTarget={(target) => void session.navigateToTarget(target)}
            onQuickCapture={() => void session.openCapture()}
            onRefresh={() =>
                void session
                    .refreshAll()
                    .catch((e: unknown) => toast.error(friendlyError(e, 'Refresh failed')))
            }
            sidebarOpen={session.settings['sidebarOpen'] !== false}
            onSidebarOpenChange={(open) => {
                void window.devLedger.settings
                    .set('sidebarOpen', open)
                    .then(() => session.setSettings((c) => ({ ...c, sidebarOpen: open })))
                    .catch((e: unknown) =>
                        toast.error(friendlyError(e, 'Sidebar preference could not be saved.')),
                    );
            }}
            activeTimer={session.activeTimer}
            vaultStatus={session.vaultStatus}
            settings={session.settings}
            onRefreshAll={session.refreshAll}
            onThemeUpdated={(nextTheme) =>
                session.setSettings((current) => ({ ...current, theme: nextTheme }))
            }
            onVaultStatusChange={session.setVaultStatus}
            onActiveTimerChange={session.setActiveTimer}
        >
            {session.loading ? (
                <div className="grid h-full place-items-center text-sm text-muted-foreground">
                    Opening your local workspace…
                </div>
            ) : (
                <WorkspaceRoutes
                    activeView={session.activeView}
                    navTarget={session.navTarget}
                    loading={session.loading}
                    viewLoading={session.viewLoading}
                    metadata={session.metadata}
                    summary={session.summary}
                    projects={session.projects}
                    notes={session.notes}
                    vaultStatus={session.vaultStatus}
                    activeTimer={session.activeTimer}
                    settings={session.settings}
                    setNavTarget={session.setNavTarget}
                    setNotes={session.setNotes}
                    setVaultStatus={session.setVaultStatus}
                    setActiveTimer={session.setActiveTimer}
                    setSettings={session.setSettings}
                    onRegisterNotesFlush={registerNotesFlush}
                    onNavigateTarget={(target) => session.navigateToTarget(target)}
                    onRefreshAll={session.refreshAll}
                    onImportProject={session.importProject}
                    onOpenSearchResult={session.openSearchResult}
                />
            )}
            <Sonner position="bottom-right" theme={session.isDarkTheme ? 'dark' : 'light'} />
        </AppShell>
    );
}
