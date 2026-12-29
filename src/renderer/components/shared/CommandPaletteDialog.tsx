import { useEffect, useMemo, useState } from 'react';
import {
    ArrowLeft,
    FolderKanban,
    HardDriveDownload,
    LockKeyhole,
    Moon,
    Play,
    Plus,
    Square,
    Sun,
    SunMoon,
    type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
    ActiveTimerRecord,
    ProjectRecord,
    SearchResult,
    TaskRecord,
    VaultStatus,
    WorkspaceNavigationTarget,
    WorkspaceViewId,
} from '@shared/contracts';
import {
    buildActionableCommands,
    type ActionableCommandId,
    type CommandPaletteMode,
} from '@/commands/command-registry';
import { Button } from '@/components/ui/button';
import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { targetFromRecord } from '@/lib/navigation';
import { formatRelative, friendlyError } from '@/lib/utils';

export interface CommandPaletteNavItem {
    id: WorkspaceViewId;
    label: string;
    icon: LucideIcon;
    shortcut?: string;
}

interface CommandPaletteDialogProps {
    open: boolean;
    navigation: CommandPaletteNavItem[];
    activeTimer?: ActiveTimerRecord | null | undefined;
    vaultStatus?: VaultStatus | undefined;
    settings?: Record<string, unknown> | undefined;
    onOpenChange: (open: boolean) => void;
    onNavigate: (view: WorkspaceViewId) => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    onQuickCapture: () => void;
    onRefreshAll?: (() => Promise<void>) | undefined;
    onThemeUpdated?: ((theme: string) => void) | undefined;
    onVaultStatusChange?: ((status: VaultStatus) => void) | undefined;
    onActiveTimerChange?: ((timer: ActiveTimerRecord | null) => void) | undefined;
}

const ACTION_ICONS: Record<ActionableCommandId, LucideIcon> = {
    'start-timer': Play,
    'stop-timer': Square,
    'new-task-project': FolderKanban,
    'switch-theme': SunMoon,
    'theme-light': Sun,
    'theme-dark': Moon,
    'theme-system': SunMoon,
    'lock-vault': LockKeyhole,
    'run-backup': HardDriveDownload,
    'run-backup-manual': HardDriveDownload,
};

export function CommandPaletteDialog({
    open,
    navigation,
    activeTimer = null,
    vaultStatus = { configured: false, unlocked: false },
    settings = {},
    onOpenChange,
    onNavigate,
    onNavigateTarget,
    onQuickCapture,
    onRefreshAll,
    onThemeUpdated,
    onVaultStatusChange,
    onActiveTimerChange,
}: CommandPaletteDialogProps) {
    const [mode, setMode] = useState<CommandPaletteMode>('root');
    const [query, setQuery] = useState('');
    const [quickResults, setQuickResults] = useState<SearchResult[]>([]);
    const [tasks, setTasks] = useState<TaskRecord[]>([]);
    const [projects, setProjects] = useState<ProjectRecord[]>([]);
    const [backupPassphrase, setBackupPassphrase] = useState('');
    const [backupBusy, setBackupBusy] = useState(false);

    useEffect(() => {
        if (!open || mode !== 'root' || !query.trim()) {
            setQuickResults([]);
            return;
        }
        let active = true;
        const timer = window.setTimeout(() => {
            void window.devLedger.search
                .query({ query: query.trim(), limit: 8 })
                .then((rows) => {
                    if (active) setQuickResults(rows);
                })
                .catch(() => {
                    if (active) setQuickResults([]);
                });
        }, 150);
        return () => {
            active = false;
            window.clearTimeout(timer);
        };
    }, [open, mode, query]);

    useEffect(() => {
        if (!open || mode !== 'timer-pick-task') return;
        let active = true;
        const timer = window.setTimeout(() => {
            void window.devLedger.tasks
                .listPage({ limit: 40, offset: 0, includeCompleted: false, query: query.trim() })
                .then((page) => {
                    if (active) setTasks(page.items);
                })
                .catch(() => {
                    if (active) setTasks([]);
                });
        }, 150);
        return () => {
            active = false;
            window.clearTimeout(timer);
        };
    }, [open, mode, query]);

    useEffect(() => {
        if (!open || mode !== 'project-new-task') return;
        let active = true;
        const timer = window.setTimeout(() => {
            void window.devLedger.projects
                .listPage({ limit: 40, offset: 0, query: query.trim() })
                .then((page) => {
                    if (active) setProjects(page.items);
                })
                .catch(() => {
                    if (active) setProjects([]);
                });
        }, 150);
        return () => {
            active = false;
            window.clearTimeout(timer);
        };
    }, [open, mode, query]);

    const currentTheme = typeof settings['theme'] === 'string' ? settings['theme'] : 'system';
    const autoBackupEnabled = settings['backup.autoEnabled'] !== false;

    const actions = useMemo(
        () =>
            open
                ? buildActionableCommands({
                      activeTimer,
                      vaultStatus,
                      currentTheme,
                      autoBackupEnabled,
                  })
                : [],
        [open, activeTimer, vaultStatus, currentTheme, autoBackupEnabled],
    );

    function closeAndReset() {
        onOpenChange(false);
        setMode('root');
        setQuery('');
        setBackupPassphrase('');
    }

    async function applyTheme(theme: 'light' | 'dark' | 'system') {
        try {
            await window.devLedger.settings.set('theme', theme);
            onThemeUpdated?.(theme);
            toast.success(
                theme === 'system' ? 'Theme set to follow system appearance' : `Switched to ${theme} mode`,
            );
            closeAndReset();
        } catch (caught) {
            toast.error(friendlyError(caught, 'Theme could not be updated.'));
        }
    }

    async function executeRootAction(id: ActionableCommandId) {
        switch (id) {
            case 'stop-timer': {
                if (!activeTimer) return;
                try {
                    const secs = await window.devLedger.tasks.stopTimer(activeTimer.taskId);
                    onActiveTimerChange?.(await window.devLedger.tasks.getActiveTimer());
                    await onRefreshAll?.();
                    toast.success(`Timer stopped · ${Math.round(secs / 60)} min`);
                    closeAndReset();
                } catch (caught) {
                    toast.error(friendlyError(caught, 'Timer could not be stopped.'));
                }
                return;
            }
            case 'start-timer':
                setMode('timer-pick-task');
                setQuery('');
                return;
            case 'new-task-project':
                setMode('project-new-task');
                setQuery('');
                return;
            case 'switch-theme':
                setMode('theme-pick');
                setQuery('');
                return;
            case 'theme-light':
                await applyTheme('light');
                return;
            case 'theme-dark':
                await applyTheme('dark');
                return;
            case 'theme-system':
                await applyTheme('system');
                return;
            case 'lock-vault': {
                if (vaultStatus.configured && vaultStatus.unlocked) {
                    try {
                        await window.devLedger.vault.lock();
                        onVaultStatusChange?.(await window.devLedger.vault.status());
                        toast.success('Vault locked');
                        closeAndReset();
                    } catch (caught) {
                        toast.error(friendlyError(caught, 'Vault could not be locked.'));
                    }
                    return;
                }
                closeAndReset();
                onNavigate('settings');
                return;
            }
            case 'run-backup': {
                if (!autoBackupEnabled) {
                    setMode('manual-backup');
                    setQuery('');
                    return;
                }
                try {
                    const result = await window.devLedger.backups.runAutomaticNow();
                    if (result.triggered) {
                        toast.success('Automatic backup snapshot completed.');
                    } else {
                        toast.message(result.reason || 'Automatic backup did not run.');
                    }
                    closeAndReset();
                } catch (caught) {
                    toast.error(friendlyError(caught, 'Backup failed.'));
                }
                return;
            }
            case 'run-backup-manual':
                setMode('manual-backup');
                setQuery('');
                return;
        }
    }

    async function submitManualBackup(event: React.FormEvent) {
        event.preventDefault();
        if (backupPassphrase.length < 12) {
            toast.error('Backup passphrase must be at least 12 characters.');
            return;
        }
        setBackupBusy(true);
        try {
            const created = await window.devLedger.backups.create(backupPassphrase);
            if (created) {
                toast.success(`Encrypted backup saved to ${created.path}`);
                closeAndReset();
            }
        } catch (caught) {
            toast.error(friendlyError(caught, 'Manual backup failed.'));
        } finally {
            setBackupBusy(false);
        }
    }

    const inputPlaceholder =
        mode === 'timer-pick-task'
            ? 'Pick a task to start timer…'
            : mode === 'project-new-task'
              ? 'Choose a project for the new task…'
              : mode === 'theme-pick'
                ? 'Choose theme…'
                : 'Jump to a note, task, project, or run a command…';

    return (
        <CommandDialog
            open={open}
            onOpenChange={(nextOpen) => {
                onOpenChange(nextOpen);
                if (!nextOpen) {
                    setMode('root');
                    setQuery('');
                    setBackupPassphrase('');
                }
            }}
            title="DevLedger command palette"
            description="Jump to a record, switch views, or run a workspace action."
        >
            {mode === 'manual-backup' ? (
                <form onSubmit={(e) => void submitManualBackup(e)} className="space-y-3 p-4">
                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            aria-label="Back to commands"
                            onClick={() => setMode('root')}
                        >
                            <ArrowLeft className="size-3.5" />
                        </Button>
                        <div>
                            <h3 className="text-sm font-semibold">Create encrypted manual backup</h3>
                            <p className="text-xs text-muted-foreground">
                                Enter a passphrase (12+ chars) for the `.nsbackup` archive.
                            </p>
                        </div>
                    </div>
                    <Input
                        type="password"
                        value={backupPassphrase}
                        onChange={(e) => setBackupPassphrase(e.target.value)}
                        placeholder="Backup passphrase (12+ characters)…"
                        aria-label="Backup passphrase"
                        autoFocus
                    />
                    <div className="flex justify-end gap-2">
                        <Button type="button" size="sm" variant="outline" onClick={() => setMode('root')}>
                            Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={backupBusy}>
                            {backupBusy ? 'Creating…' : 'Choose file & backup'}
                        </Button>
                    </div>
                </form>
            ) : (
                <>
                    <CommandInput value={query} onValueChange={setQuery} placeholder={inputPlaceholder} />
                    <CommandList>
                        <CommandEmpty>No matching command or record.</CommandEmpty>
                        {mode !== 'root' && (
                            <CommandGroup>
                                <CommandItem
                                    value="back-to-commands"
                                    onSelect={() => {
                                        setMode('root');
                                        setQuery('');
                                    }}
                                >
                                    <ArrowLeft className="size-4 text-muted-foreground" />
                                    <span>Back to commands</span>
                                </CommandItem>
                            </CommandGroup>
                        )}

                        {mode === 'timer-pick-task' && (
                            <CommandGroup heading="Start timer on task">
                                {tasks.map((task) => (
                                    <CommandItem
                                        key={task.id}
                                        value={`${task.title} ${task.id}`}
                                        onSelect={() => {
                                            void window.devLedger.tasks
                                                .startTimer(task.id)
                                                .then(async () => {
                                                    onActiveTimerChange?.(
                                                        await window.devLedger.tasks.getActiveTimer(),
                                                    );
                                                    await onRefreshAll?.();
                                                    toast.success(`Timer started for ${task.title}`);
                                                    closeAndReset();
                                                })
                                                .catch((caught) =>
                                                    toast.error(
                                                        friendlyError(caught, 'Timer could not be started.'),
                                                    ),
                                                );
                                        }}
                                    >
                                        <Play className="size-4 text-muted-foreground" />
                                        <span className="min-w-0 flex-1 truncate">{task.title}</span>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {mode === 'theme-pick' && (
                            <CommandGroup heading="Theme">
                                {(
                                    [
                                        ['light', 'Light mode', Sun],
                                        ['dark', 'Dark mode', Moon],
                                        ['system', 'Follow system', SunMoon],
                                    ] as const
                                ).map(([value, label, Icon]) => (
                                    <CommandItem
                                        key={value}
                                        value={`${label} ${value}`}
                                        onSelect={() => void applyTheme(value)}
                                    >
                                        <Icon className="size-4 text-muted-foreground" />
                                        <span>{label}</span>
                                        {currentTheme === value && (
                                            <span className="ml-auto text-xs text-primary">Active</span>
                                        )}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {mode === 'project-new-task' && (
                            <CommandGroup heading="New task in project">
                                {projects.map((project) => (
                                    <CommandItem
                                        key={project.id}
                                        value={`${project.name} ${project.id}`}
                                        onSelect={() => {
                                            closeAndReset();
                                            onNavigateTarget({
                                                view: 'tasks',
                                                projectId: project.id,
                                                action: 'new-task',
                                            });
                                        }}
                                    >
                                        <FolderKanban className="size-4 text-muted-foreground" />
                                        <span className="min-w-0 flex-1 truncate">{project.name}</span>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}

                        {mode === 'root' && (
                            <>
                                {quickResults.length > 0 && (
                                    <CommandGroup heading="Records">
                                        {quickResults.map((result) => (
                                            <CommandItem
                                                key={`${result.type}:${result.id}`}
                                                value={`record-${result.type}-${result.title}-${result.id}`}
                                                keywords={[result.title, result.excerpt, result.type, query]}
                                                onSelect={() => {
                                                    closeAndReset();
                                                    onNavigateTarget(
                                                        targetFromRecord(
                                                            result.type,
                                                            result.id,
                                                            result.projectId,
                                                        ),
                                                    );
                                                }}
                                            >
                                                <span className="rounded border border-border/70 bg-surface-subtle px-1.5 py-0.5 text-[11px] font-medium uppercase text-foreground/85">
                                                    {result.type}
                                                </span>
                                                <span className="min-w-0 flex-1 truncate font-medium">
                                                    {result.title}
                                                </span>
                                                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                                                    {formatRelative(result.updatedAt)}
                                                </span>
                                            </CommandItem>
                                        ))}
                                    </CommandGroup>
                                )}

                                <CommandGroup heading="Actions">
                                    {actions.map((action) => {
                                        const Icon = ACTION_ICONS[action.id];
                                        return (
                                            <CommandItem
                                                key={action.id}
                                                value={`${action.title} ${action.description}`}
                                                keywords={action.keywords}
                                                onSelect={() => void executeRootAction(action.id)}
                                            >
                                                <Icon className="size-4 text-muted-foreground" />
                                                <span className="min-w-0 flex-1 truncate">
                                                    {action.title}
                                                </span>
                                                {action.badge && (
                                                    <span className="ml-auto rounded border border-border/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                                                        {action.badge}
                                                    </span>
                                                )}
                                            </CommandItem>
                                        );
                                    })}
                                </CommandGroup>

                                <CommandGroup heading="Navigate">
                                    {navigation.map((item) => {
                                        const Icon = item.icon;
                                        return (
                                            <CommandItem
                                                key={item.id}
                                                value={`${item.label} ${item.id}`}
                                                onSelect={() => {
                                                    closeAndReset();
                                                    onNavigate(item.id);
                                                }}
                                            >
                                                <Icon className="size-4 text-muted-foreground" />
                                                <span>{item.label}</span>
                                                {item.shortcut && (
                                                    <Kbd className="ml-auto">{item.shortcut}</Kbd>
                                                )}
                                            </CommandItem>
                                        );
                                    })}
                                </CommandGroup>

                                <CommandGroup heading="Create">
                                    <CommandItem
                                        value="quick capture new note"
                                        onSelect={() => {
                                            closeAndReset();
                                            onQuickCapture();
                                        }}
                                    >
                                        <Plus className="size-4 text-muted-foreground" />
                                        <span>Quick capture</span>
                                        <Kbd className="ml-auto">Ctrl ⇧ Space</Kbd>
                                    </CommandItem>
                                </CommandGroup>
                            </>
                        )}
                    </CommandList>
                </>
            )}
        </CommandDialog>
    );
}
