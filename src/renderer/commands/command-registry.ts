import type { ActiveTimerRecord, ProjectRecord, TaskRecord, VaultStatus } from '@shared/contracts';

export type CommandPaletteMode =
    'root' | 'timer-pick-task' | 'theme-pick' | 'project-new-task' | 'manual-backup';

export type ActionableCommandId =
    | 'start-timer'
    | 'stop-timer'
    | 'switch-theme'
    | 'theme-light'
    | 'theme-dark'
    | 'theme-system'
    | 'lock-vault'
    | 'new-task-project'
    | 'run-backup'
    | 'run-backup-manual';

export interface CommandActionSummary {
    id: ActionableCommandId;
    title: string;
    description: string;
    keywords: string[];
    badge?: string;
}

export interface PaletteCommandData {
    activeTimer: ActiveTimerRecord | null;
    vaultStatus: VaultStatus;
    currentTheme: string;
    autoBackupEnabled: boolean;
    tasks?: TaskRecord[];
    projects?: ProjectRecord[];
}

/**
 * Returns the centralized list of actionable workspace commands displayed in the Command Palette.
 */
export function buildActionableCommands(data: PaletteCommandData): CommandActionSummary[] {
    const items: CommandActionSummary[] = [];

    if (data.activeTimer) {
        items.push({
            id: 'stop-timer',
            title: 'Stop active timer',
            description: 'End the currently running task timer and record elapsed time',
            keywords: ['timer', 'stop', 'time', 'track'],
            badge: 'Running',
        });
    }
    items.push({
        id: 'start-timer',
        title: 'Start timer…',
        description: 'Pick an active task to begin time tracking immediately',
        keywords: ['start', 'timer', 'track', 'stopwatch', 'time'],
    });
    items.push({
        id: 'new-task-project',
        title: 'New task in project…',
        description: 'Select a project and open task creation pre-assigned to it',
        keywords: ['new', 'task', 'project', 'create', 'todo'],
    });
    items.push({
        id: 'switch-theme',
        title: 'Switch theme…',
        description: `Current theme: ${data.currentTheme || 'system'} (Light, Dark, System)`,
        keywords: ['theme', 'dark', 'light', 'mode', 'appearance'],
    });
    if (data.vaultStatus.configured) {
        items.push({
            id: 'lock-vault',
            title: data.vaultStatus.unlocked ? 'Lock vault' : 'Vault is locked (open settings)',
            description: data.vaultStatus.unlocked
                ? 'Immediately lock encryption keys and hide protected notes and secrets'
                : 'Jump to Vault settings to unlock',
            keywords: ['vault', 'lock', 'security', 'encrypt', 'privacy'],
            badge: data.vaultStatus.unlocked ? 'Unlocked' : 'Locked',
        });
    } else {
        items.push({
            id: 'lock-vault',
            title: 'Configure Vault encryption',
            description: 'Set up your workspace passphrase in Settings -> Vault',
            keywords: ['vault', 'lock', 'setup', 'encrypt'],
        });
    }
    items.push({
        id: 'run-backup',
        title: data.autoBackupEnabled ? 'Run automatic backup now' : 'Run backup',
        description: data.autoBackupEnabled
            ? 'Trigger an encrypted automatic backup snapshot right now'
            : 'Automatic snapshots disabled — open encrypted manual backup dialog',
        keywords: ['backup', 'snapshot', 'export', 'archive'],
    });
    items.push({
        id: 'run-backup-manual',
        title: 'Create encrypted manual backup…',
        description: 'Choose a destination file and passphrase for a `.nsbackup` archive',
        keywords: ['backup', 'manual', 'nsbackup', 'passphrase'],
    });

    return items;
}
