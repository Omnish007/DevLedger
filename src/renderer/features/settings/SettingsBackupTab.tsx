import { useEffect, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    Clipboard,
    Download,
    Upload,
} from 'lucide-react';
import type { BackupCreationResult } from '@shared/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useConfirm } from '@/components/shared/confirm-context';
import { cn, friendlyError } from '@/lib/utils';

interface SettingsBackupTabProps {
    settings: Record<string, unknown>;
    onSettingChange: (key: string, value: unknown) => Promise<void>;
    onCreateBackup: (passphrase: string) => Promise<BackupCreationResult | null>;
    onRestoreBackup: (secret: string, recovery?: boolean) => Promise<string | null>;
    onActivateRestoreCopy: (path: string) => Promise<{ staged: boolean; restartRequired: boolean }>;
    onGetRestoreActivationStatus: () => Promise<boolean>;
    onRollbackRestoreActivation: () => Promise<void>;
    onCommitRestoreActivation: () => Promise<void>;
    onChooseExternalBackupDestination: () => Promise<{ directory: string; sameVolume: boolean } | null>;
    onClearExternalBackupDestination: () => Promise<void>;
    onChooseOfflineBackupDestination: () => Promise<{ directory: string; sameVolume: boolean } | null>;
    onClearOfflineBackupDestination: () => Promise<void>;
}

export function SettingsBackupTab(props: SettingsBackupTabProps) {
    const confirm = useConfirm();
    const [backupPassphrase, setBackupPassphrase] = useState('');
    const [backupRecoveryKey, setBackupRecoveryKey] = useState('');
    const [useBackupRecovery, setUseBackupRecovery] = useState(false);
    const [restorePassphrase, setRestorePassphrase] = useState('');
    const [restoreRecoveryKey, setRestoreRecoveryKey] = useState('');
    const [restoreCopyPath, setRestoreCopyPath] = useState<string | null>(null);
    const [restoreRollbackAvailable, setRestoreRollbackAvailable] = useState(false);
    const [showVerification, setShowVerification] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    const { onGetRestoreActivationStatus } = props;
    useEffect(() => {
        let active = true;
        void onGetRestoreActivationStatus()
            .then((ok) => {
                if (active) setRestoreRollbackAvailable(ok);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [onGetRestoreActivationStatus]);

    const autoEnabled = props.settings['backup.autoEnabled'] === true;
    const autoLastRun =
        typeof props.settings['backup.autoLastRun'] === 'string'
            ? props.settings['backup.autoLastRun']
            : null;
    const autoError =
        typeof props.settings['backup.autoLastError'] === 'string'
            ? props.settings['backup.autoLastError']
            : null;
    const extDir =
        typeof props.settings['backup.externalDirectory'] === 'string'
            ? props.settings['backup.externalDirectory']
            : null;
    const offDir =
        typeof props.settings['backup.offlineDirectory'] === 'string'
            ? props.settings['backup.offlineDirectory']
            : null;

    async function runAction(fn: () => Promise<void>, fallback: string) {
        setSaving(true);
        setError('');
        setMessage('');
        try {
            await fn();
        } catch (e) {
            setError(friendlyError(e, fallback));
        } finally {
            setSaving(false);
        }
    }

    const destinations = [
        {
            label: 'Independent backup destination',
            dir: extDir,
            keyDir: 'backup.externalDirectory',
            keySame: 'backup.externalSameVolume',
            choose: props.onChooseExternalBackupDestination,
            clear: props.onClearExternalBackupDestination,
            btn: 'Choose drive',
        },
        {
            label: 'Second removable / offline drive',
            dir: offDir,
            keyDir: 'backup.offlineDirectory',
            keySame: 'backup.offlineSameVolume',
            choose: props.onChooseOfflineBackupDestination,
            clear: props.onClearOfflineBackupDestination,
            btn: 'Choose second drive',
        },
    ];

    return (
        <div className="space-y-6">
            {error && (
                <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {message && (
                <Alert variant="success" role="status">
                    <CheckCircle2 className="size-4" />
                    <AlertDescription className="break-all">{message}</AlertDescription>
                </Alert>
            )}

            {/* 1. Automated Snapshots & Destinations */}
            <section>
                <p className="settings-group-label">Automated snapshots</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                                <p className="settings-row-title">Encrypted backups & destinations</p>
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            'size-1.5 rounded-full',
                                            autoEnabled ? 'bg-success' : 'bg-warning',
                                        )}
                                    />
                                    {autoEnabled ? 'Auto-snapshots active' : 'Auto-snapshots unavailable'}
                                </span>
                            </div>
                            <p className="settings-row-desc">
                                {autoLastRun
                                    ? `Last verified local snapshot ${new Date(autoLastRun).toLocaleString()}.`
                                    : 'Consistent SQLite + object archives verified with SHA-256.'}
                            </p>
                        </div>
                    </div>

                    {autoError && (
                        <div className="border-t border-warning/25 bg-warning-subtle/60 px-4 py-2.5 text-xs text-warning-foreground">
                            {autoError}
                        </div>
                    )}

                    {destinations.map((dest) => (
                        <div
                            key={dest.keyDir}
                            className="settings-row flex-col items-stretch sm:flex-row sm:items-center"
                        >
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <p className="settings-row-title">{dest.label}</p>
                                <p className="break-all font-mono text-[11px] text-muted-foreground">
                                    {dest.dir ?? 'Not configured'}
                                </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 text-xs"
                                    disabled={saving}
                                    onClick={() =>
                                        void runAction(async () => {
                                            const picked = await dest.choose();
                                            if (!picked) return;
                                            await props.onSettingChange(dest.keyDir, picked.directory);
                                            await props.onSettingChange(dest.keySame, picked.sameVolume);
                                            setMessage('Backup destination updated.');
                                        }, 'Could not save destination.')
                                    }
                                >
                                    {dest.btn}
                                </Button>
                                {dest.dir && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-8 text-xs text-muted-foreground hover:text-foreground"
                                        disabled={saving}
                                        onClick={() =>
                                            void runAction(async () => {
                                                await dest.clear();
                                                await props.onSettingChange(dest.keyDir, null);
                                                await props.onSettingChange(dest.keySame, null);
                                                setMessage('Destination cleared.');
                                            }, 'Could not clear destination.')
                                        }
                                    >
                                        Remove
                                    </Button>
                                )}
                            </div>
                        </div>
                    ))}

                    <button
                        type="button"
                        onClick={() => setShowVerification((v) => !v)}
                        className="flex w-full items-center justify-between border-t border-border/70 px-4 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-hover/50 hover:text-foreground"
                    >
                        <span className="inline-flex items-center gap-1.5 font-medium">
                            {showVerification ? (
                                <ChevronDown className="size-3.5" />
                            ) : (
                                <ChevronRight className="size-3.5" />
                            )}
                            How snapshot verification works
                        </span>
                        <span className="font-mono text-[11px] opacity-75">30m · SHA-256</span>
                    </button>
                    {showVerification && (
                        <div className="border-t border-border/70 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
                            Snapshots run automatically every 30 minutes when a secure OS keychain is present,
                            restore-verify into an isolated copy before retention cleanup, and mirror
                            atomically to mounted external volumes.
                        </div>
                    )}
                </div>
            </section>

            {/* 2. Manual Encrypted Archive */}
            <section>
                <p className="settings-group-label">Manual encrypted archive</p>
                <div className="settings-group">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void runAction(async () => {
                                const r = await props.onCreateBackup(backupPassphrase);
                                if (r) {
                                    setBackupRecoveryKey(r.recoveryKey);
                                    setBackupPassphrase('');
                                    setMessage(`Encrypted backup saved: ${r.path}`);
                                }
                            }, 'Backup creation failed.');
                        }}
                        className="settings-row flex-col items-stretch sm:flex-row sm:items-center"
                    >
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <Label
                                htmlFor="backup-create-passphrase"
                                className="settings-row-title cursor-pointer"
                            >
                                Backup passphrase
                            </Label>
                            <p className="settings-row-desc">
                                Export a portable AES-256-GCM archive with a single-use recovery key.
                            </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            <Input
                                id="backup-create-passphrase"
                                type="password"
                                minLength={12}
                                autoComplete="new-password"
                                value={backupPassphrase}
                                onChange={(e) => setBackupPassphrase(e.target.value)}
                                placeholder="At least 12 characters"
                                className="h-8 w-full text-xs sm:w-52"
                                required
                            />
                            <Button
                                type="submit"
                                size="sm"
                                className="h-8 gap-1.5 text-xs"
                                disabled={saving || backupPassphrase.length < 12}
                            >
                                <Download className="size-3.5" aria-hidden="true" />
                                Create backup
                            </Button>
                        </div>
                    </form>

                    {backupRecoveryKey && (
                        <div className="space-y-2 border-t border-warning/25 bg-warning-subtle/60 px-4 py-3.5 text-xs text-warning-foreground">
                            <p className="font-semibold">Save portable recovery key (shown once)</p>
                            <div className="flex items-center gap-2">
                                <code className="flex-1 break-all rounded-md border border-warning/25 bg-card p-2 font-mono text-[11px] text-foreground">
                                    {backupRecoveryKey}
                                </code>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    aria-label="Copy recovery key"
                                    className="h-8 bg-card"
                                    onClick={() => void navigator.clipboard.writeText(backupRecoveryKey)}
                                >
                                    <Clipboard className="size-3.5" />
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </section>

            {/* 3. Restore & Recovery */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Restore & recovery</p>
                    <button
                        type="button"
                        className="mb-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => {
                            setUseBackupRecovery((v) => !v);
                            setRestorePassphrase('');
                            setRestoreRecoveryKey('');
                        }}
                    >
                        {useBackupRecovery ? 'Use passphrase' : 'Use recovery key'}
                    </button>
                </div>
                <div className="settings-group">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault();
                            void runAction(async () => {
                                const secret = useBackupRecovery ? restoreRecoveryKey : restorePassphrase;
                                const path = await props.onRestoreBackup(secret, useBackupRecovery);
                                setRestoreCopyPath(path);
                                if (path) {
                                    setRestorePassphrase('');
                                    setRestoreRecoveryKey('');
                                    setMessage(`Validated recovery copy ready: ${path}`);
                                }
                            }, 'Backup restore failed.');
                        }}
                        className="settings-row flex-col items-stretch sm:flex-row sm:items-center"
                    >
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <Label
                                htmlFor="backup-restore-secret"
                                className="settings-row-title cursor-pointer"
                            >
                                Restore from archive ({useBackupRecovery ? 'Recovery key' : 'Passphrase'})
                            </Label>
                            <p className="settings-row-desc">
                                Decrypts and validates an archive into an isolated staging copy first.
                            </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                            <Input
                                id="backup-restore-secret"
                                type="password"
                                value={useBackupRecovery ? restoreRecoveryKey : restorePassphrase}
                                onChange={(e) =>
                                    useBackupRecovery
                                        ? setRestoreRecoveryKey(e.target.value)
                                        : setRestorePassphrase(e.target.value)
                                }
                                placeholder={
                                    useBackupRecovery ? 'Enter recovery key' : 'Enter backup passphrase'
                                }
                                className="h-8 w-full text-xs sm:w-52"
                                required
                            />
                            <Button
                                type="submit"
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1.5 text-xs"
                                disabled={saving}
                            >
                                <Upload className="size-3.5" aria-hidden="true" />
                                Restore as copy
                            </Button>
                        </div>
                    </form>

                    {restoreCopyPath && (
                        <div className="settings-row bg-primary/[0.04]">
                            <p className="min-w-0 flex-1 text-xs font-medium text-foreground">
                                Verified copy validated and ready for activation.
                            </p>
                            <Button
                                type="button"
                                size="sm"
                                className="h-8 text-xs"
                                disabled={saving}
                                onClick={() => {
                                    if (saving) return;
                                    void (async () => {
                                        if (
                                            await confirm({
                                                title: 'Activate verified restore?',
                                                description:
                                                    'DevLedger will stage promotion and verify integrity on restart.',
                                                confirmLabel: 'Stage restore',
                                                tone: 'warning',
                                            })
                                        )
                                            await runAction(async () => {
                                                await props.onActivateRestoreCopy(restoreCopyPath);
                                                setMessage(
                                                    'Staged restore activation. Restart DevLedger to switch.',
                                                );
                                            }, 'Activation failed.');
                                    })();
                                }}
                            >
                                Activate staged restore
                            </Button>
                        </div>
                    )}

                    {restoreRollbackAvailable && (
                        <div className="settings-row">
                            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                                Restored workspace pending final confirmation.
                            </p>
                            <div className="flex shrink-0 items-center gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    className="h-8 text-xs"
                                    disabled={saving}
                                    onClick={() =>
                                        void runAction(async () => {
                                            await props.onCommitRestoreActivation();
                                            setRestoreRollbackAvailable(false);
                                            setMessage('Restored workspace confirmed.');
                                        }, 'Commit failed.')
                                    }
                                >
                                    Confirm restored workspace
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 text-xs"
                                    disabled={saving}
                                    onClick={() =>
                                        void runAction(props.onRollbackRestoreActivation, 'Rollback failed.')
                                    }
                                >
                                    Roll back
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
