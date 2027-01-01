import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, LockKeyhole } from 'lucide-react';
import type { VaultStatus } from '@shared/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { cn, friendlyError } from '@/lib/utils';

interface SettingsVaultTabProps {
    settings: Record<string, unknown>;
    vaultStatus: VaultStatus;
    onSettingChange: (key: string, value: unknown) => Promise<void>;
    onVaultSetup: (passphrase: string) => Promise<string>;
    onVaultUnlock: (secret: string, recovery?: boolean) => Promise<void>;
    onVaultLock: () => Promise<void>;
    onVaultChangePassphrase: (passphrase: string) => Promise<void>;
    onConfigureVaultDeviceUnlock: (enabled: boolean) => Promise<void>;
}

export function SettingsVaultTab({
    settings,
    vaultStatus,
    onSettingChange,
    onVaultSetup,
    onVaultUnlock,
    onVaultLock,
    onVaultChangePassphrase,
    onConfigureVaultDeviceUnlock,
}: SettingsVaultTabProps) {
    const [passphrase, setPassphrase] = useState('');
    const [confirmPassphrase, setConfirmPassphrase] = useState('');
    const [rotatePassphrase, setRotatePassphrase] = useState('');
    const [confirmRotatePassphrase, setConfirmRotatePassphrase] = useState('');
    const [recoveryKey, setRecoveryKey] = useState('');
    const [recoveryVisible, setRecoveryVisible] = useState(false);
    const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
    const [useRecovery, setUseRecovery] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const deviceUnlockEnabled = settings['vault.deviceUnlockEnabled'] === true;
    const timeoutMinutes =
        typeof settings['vault.autoLockMinutes'] === 'number' ? settings['vault.autoLockMinutes'] : 15;

    useEffect(() => {
        if (vaultStatus.unlocked) {
            setPassphrase('');
            setConfirmPassphrase('');
            setUseRecovery(false);
        } else {
            setRotatePassphrase('');
            setConfirmRotatePassphrase('');
        }
    }, [vaultStatus.unlocked]);

    async function runVault(action: () => Promise<void>, fallback: string) {
        setSaving(true);
        setError('');
        setMessage('');
        try {
            await action();
        } catch (e) {
            setError(friendlyError(e, fallback));
        } finally {
            setSaving(false);
        }
    }

    const statusDot = vaultStatus.configured
        ? vaultStatus.unlocked
            ? 'bg-success'
            : 'bg-warning'
        : 'bg-muted-foreground/45';
    const statusLabel = vaultStatus.configured
        ? vaultStatus.unlocked
            ? 'Unlocked'
            : 'Locked'
        : 'Not configured';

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
                    <AlertDescription>{message}</AlertDescription>
                </Alert>
            )}

            {/* 1. Vault Encryption State */}
            <section>
                <p className="settings-group-label">Encryption</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                                <p className="settings-row-title">Protected notes vault</p>
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                    <span
                                        aria-hidden="true"
                                        className={cn('size-1.5 rounded-full', statusDot)}
                                    />
                                    {statusLabel}
                                </span>
                            </div>
                            <p className="settings-row-desc">
                                AES-256-GCM encryption with Argon2id key derivation for sensitive notes and
                                files.
                            </p>
                        </div>
                        {vaultStatus.configured && vaultStatus.unlocked && (
                            <Button
                                size="sm"
                                variant="outline"
                                className="h-8 gap-1.5 px-3 text-xs"
                                disabled={saving}
                                onClick={() => void runVault(onVaultLock, 'Lock failed.')}
                            >
                                <LockKeyhole className="size-3.5" aria-hidden="true" />
                                Lock vault
                            </Button>
                        )}
                    </div>

                    {!vaultStatus.configured ? (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (passphrase !== confirmPassphrase) {
                                    setError('The passphrases do not match.');
                                    return;
                                }
                                void runVault(async () => {
                                    const key = await onVaultSetup(passphrase);
                                    setRecoveryKey(key);
                                    setRecoveryVisible(true);
                                    setPassphrase('');
                                    setConfirmPassphrase('');
                                }, 'Vault setup failed.');
                            }}
                            className="space-y-3 border-t border-border/70 px-4 py-3.5"
                        >
                            <div className="grid gap-3 sm:grid-cols-2">
                                <label className="block space-y-1 text-xs font-medium text-foreground">
                                    <span>Master passphrase</span>
                                    <Input
                                        type="password"
                                        autoComplete="new-password"
                                        minLength={12}
                                        value={passphrase}
                                        onChange={(e) => setPassphrase(e.target.value)}
                                        placeholder="At least 12 characters"
                                        className="h-8 text-xs"
                                        required
                                    />
                                </label>
                                <label className="block space-y-1 text-xs font-medium text-foreground">
                                    <span>Confirm passphrase</span>
                                    <Input
                                        type="password"
                                        autoComplete="new-password"
                                        minLength={12}
                                        value={confirmPassphrase}
                                        onChange={(e) => setConfirmPassphrase(e.target.value)}
                                        placeholder="Re-enter passphrase"
                                        className="h-8 text-xs"
                                        required
                                    />
                                </label>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <p className="settings-row-desc">Passphrases are never written to disk.</p>
                                <Button
                                    type="submit"
                                    size="sm"
                                    className="h-8 text-xs"
                                    disabled={
                                        saving || passphrase.length < 12 || passphrase !== confirmPassphrase
                                    }
                                >
                                    Create vault
                                </Button>
                            </div>
                        </form>
                    ) : !vaultStatus.unlocked ? (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                void runVault(async () => {
                                    await onVaultUnlock(passphrase, useRecovery);
                                    setPassphrase('');
                                    setUseRecovery(false);
                                }, 'Vault unlock failed.');
                            }}
                            className="space-y-3 border-t border-border/70 px-4 py-3.5"
                        >
                            <label className="block space-y-1 text-xs font-medium text-foreground">
                                <span>{useRecovery ? 'Offline recovery key' : 'Master passphrase'}</span>
                                <Input
                                    type="password"
                                    autoComplete="current-password"
                                    value={passphrase}
                                    onChange={(e) => setPassphrase(e.target.value)}
                                    className="h-8 max-w-md text-xs"
                                    required
                                />
                            </label>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    type="submit"
                                    size="sm"
                                    className="h-8 text-xs"
                                    disabled={saving || !passphrase}
                                >
                                    Unlock vault
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-8 text-xs text-muted-foreground hover:text-foreground"
                                    onClick={() => {
                                        setUseRecovery((v) => !v);
                                        setPassphrase('');
                                    }}
                                >
                                    {useRecovery ? 'Use passphrase' : 'Use recovery key'}
                                </Button>
                            </div>
                        </form>
                    ) : (
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (rotatePassphrase !== confirmRotatePassphrase) {
                                    setError('The passphrases do not match.');
                                    return;
                                }
                                void runVault(async () => {
                                    await onVaultChangePassphrase(rotatePassphrase);
                                    setRotatePassphrase('');
                                    setConfirmRotatePassphrase('');
                                    setMessage('Vault passphrase changed.');
                                }, 'Passphrase change failed.');
                            }}
                            className="space-y-2.5 border-t border-border/70 px-4 py-3.5"
                        >
                            <p className="settings-row-title">Rotate master passphrase</p>
                            <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                                <Input
                                    aria-label="New passphrase"
                                    type="password"
                                    autoComplete="new-password"
                                    minLength={12}
                                    placeholder="New passphrase"
                                    value={rotatePassphrase}
                                    onChange={(e) => setRotatePassphrase(e.target.value)}
                                    className="h-8 text-xs"
                                    required
                                />
                                <Input
                                    aria-label="Confirm passphrase"
                                    type="password"
                                    autoComplete="new-password"
                                    minLength={12}
                                    placeholder="Confirm passphrase"
                                    value={confirmRotatePassphrase}
                                    onChange={(e) => setConfirmRotatePassphrase(e.target.value)}
                                    className="h-8 text-xs"
                                    required
                                />
                                <Button
                                    type="submit"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 text-xs"
                                    disabled={
                                        saving ||
                                        rotatePassphrase.length < 12 ||
                                        rotatePassphrase !== confirmRotatePassphrase
                                    }
                                >
                                    Update passphrase
                                </Button>
                            </div>
                        </form>
                    )}

                    {recoveryVisible && (
                        <div className="space-y-3 border-t border-warning/25 bg-warning-subtle/60 px-4 py-3.5 text-xs text-warning-foreground">
                            <p className="font-semibold">Save offline recovery key (shown once)</p>
                            <code className="block break-all rounded-md border border-warning/25 bg-card p-2.5 font-mono text-[11px] text-foreground">
                                {recoveryKey}
                            </code>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <Checkbox
                                        id="recovery-key-saved"
                                        checked={recoveryConfirmed}
                                        onCheckedChange={(c) => setRecoveryConfirmed(c === true)}
                                    />
                                    <Label htmlFor="recovery-key-saved" className="text-xs">
                                        I have saved this recovery key safely.
                                    </Label>
                                </div>
                                <Button
                                    size="sm"
                                    className="h-8 text-xs"
                                    disabled={!recoveryConfirmed}
                                    onClick={() => {
                                        setRecoveryVisible(false);
                                        setRecoveryConfirmed(false);
                                        setRecoveryKey('');
                                    }}
                                >
                                    Done
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            </section>

            {/* 2. Session & Unlock Policy */}
            <section>
                <p className="settings-group-label">Session policy</p>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <Label
                                htmlFor="vault-inactivity-timeout"
                                className="settings-row-title cursor-pointer"
                            >
                                Auto-lock timeout
                            </Label>
                            <p className="settings-row-desc">
                                Automatically lock after inactivity or OS screen lock.
                            </p>
                        </div>
                        <NativeSelect
                            id="vault-inactivity-timeout"
                            aria-label="Vault inactivity timeout"
                            value={String(timeoutMinutes)}
                            disabled={saving}
                            onChange={(e) => {
                                const minutes = Number(e.target.value);
                                void runVault(async () => {
                                    await onSettingChange('vault.autoLockMinutes', minutes);
                                    setMessage('Auto-lock timeout updated.');
                                }, 'Auto-lock timeout could not be updated.');
                            }}
                            className="h-8 w-40 text-xs"
                        >
                            <NativeSelectOption value="0">Disabled</NativeSelectOption>
                            <NativeSelectOption value="5">5 minutes</NativeSelectOption>
                            <NativeSelectOption value="15">15 minutes</NativeSelectOption>
                            <NativeSelectOption value="30">30 minutes</NativeSelectOption>
                            <NativeSelectOption value="60">1 hour</NativeSelectOption>
                            <NativeSelectOption value="120">2 hours</NativeSelectOption>
                        </NativeSelect>
                    </div>

                    {vaultStatus.configured && (
                        <div className="settings-row items-start">
                            <div className="min-w-0 flex-1 space-y-0.5">
                                <Label
                                    htmlFor="vault-device-unlock"
                                    className="settings-row-title cursor-pointer"
                                >
                                    Unlock automatically with this device
                                </Label>
                                <p className="settings-row-desc">
                                    Stores the random vault key in the OS credential store (not your
                                    passphrase).
                                </p>
                            </div>
                            <Checkbox
                                id="vault-device-unlock"
                                className="mt-1"
                                checked={deviceUnlockEnabled}
                                disabled={saving || (!vaultStatus.unlocked && !deviceUnlockEnabled)}
                                onCheckedChange={(c) =>
                                    void runVault(async () => {
                                        const en = c === true;
                                        await onConfigureVaultDeviceUnlock(en);
                                        await onSettingChange('vault.deviceUnlockEnabled', en);
                                        setMessage(
                                            en
                                                ? 'OS keychain unlock enabled.'
                                                : 'OS keychain unlock disabled.',
                                        );
                                    }, 'Device unlock could not be updated.')
                                }
                            />
                        </div>
                    )}
                </div>
            </section>
        </div>
    );
}
