import { useEffect, useState } from 'react';
import { AlertTriangle, KeyRound, ShieldCheck } from 'lucide-react';
import type { Range } from '@tiptap/core';
import type { SecretBlockKind, SecretBlockSummary, VaultStatus } from '@shared/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { friendlyError } from '@/lib/utils';
import { SECRET_KIND_LABELS } from './secret-block-context';

export type SecretModalState =
    | { mode: 'create'; noteId: string; range?: Range | undefined }
    | { mode: 'edit'; block: SecretBlockSummary }
    | { mode: 'unlock'; resumeCreateRange?: Range | undefined }
    | null;

interface SecretBlockDialogProps {
    modal: SecretModalState;
    vaultStatus: VaultStatus;
    noteId: string;
    onClose: () => void;
    onOpenSettingsVault: () => void;
    onUnlockVault?: ((secret: string, recovery?: boolean) => Promise<void>) | undefined;
    onUnlocked?: ((resumeCreateRange?: Range) => void) | undefined;
    onCreated: (summary: SecretBlockSummary, range?: Range) => void;
    onUpdated: (summary: SecretBlockSummary) => void;
}

const KIND_OPTIONS = Object.entries(SECRET_KIND_LABELS) as Array<[SecretBlockKind, string]>;

export function SecretBlockDialog({
    modal,
    vaultStatus,
    noteId,
    onClose,
    onOpenSettingsVault,
    onUnlockVault,
    onUnlocked,
    onCreated,
    onUpdated,
}: SecretBlockDialogProps) {
    const [label, setLabel] = useState('');
    const [kind, setKind] = useState<SecretBlockKind>('env');
    const [plaintext, setPlaintext] = useState('');
    const [passphrase, setPassphrase] = useState('');
    const [recoveryMode, setRecoveryMode] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        setError('');
        setBusy(false);
        setPassphrase('');
        setPlaintext('');
        setRecoveryMode(false);
        if (modal?.mode === 'edit') {
            setLabel(modal.block.label);
            setKind(modal.block.kind);
        } else {
            setLabel('');
            setKind('env');
        }
    }, [modal]);

    function resetAndClose() {
        setPlaintext('');
        setPassphrase('');
        setError('');
        onClose();
    }

    async function handleSaveSecret() {
        if (!modal || modal.mode === 'unlock') return;
        if (!label.trim()) {
            setError('Enter a descriptive label (e.g., Stripe Production Key).');
            return;
        }
        if (modal.mode === 'create' && !plaintext) {
            setError('Enter the secret content to encrypt.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            if (modal.mode === 'create') {
                const created = await window.devLedger.notes.secrets.create({
                    noteId: modal.noteId || noteId,
                    label: label.trim(),
                    kind,
                    plaintext,
                });
                setPlaintext('');
                onCreated(created, modal.range);
            } else {
                const updated = await window.devLedger.notes.secrets.update(modal.block.id, {
                    label: label.trim(),
                    kind,
                    ...(plaintext ? { plaintext } : {}),
                });
                setPlaintext('');
                onUpdated(updated);
            }
        } catch (caught) {
            setError(friendlyError(caught, 'Secret block could not be saved.'));
        } finally {
            setBusy(false);
        }
    }

    async function handleUnlock() {
        if (!onUnlockVault) {
            resetAndClose();
            onOpenSettingsVault();
            return;
        }
        if (!passphrase) {
            setError(recoveryMode ? 'Enter your offline recovery key.' : 'Enter your Vault passphrase.');
            return;
        }
        setBusy(true);
        setError('');
        try {
            await onUnlockVault(passphrase, recoveryMode);
            setPassphrase('');
            if (modal?.mode === 'unlock' && onUnlocked) {
                onUnlocked(modal.resumeCreateRange);
            } else {
                onClose();
            }
        } catch (caught) {
            setError(friendlyError(caught, 'Vault unlock failed.'));
        } finally {
            setBusy(false);
        }
    }

    const isUnlock = modal?.mode === 'unlock';
    const isEdit = modal?.mode === 'edit';

    return (
        <Dialog open={modal !== null} onOpenChange={(open) => !open && resetAndClose()}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-base">
                        {isUnlock ? (
                            <>
                                <KeyRound className="size-4 text-amber-500" />
                                {vaultStatus.configured ? 'Unlock Vault' : 'Vault Setup Required'}
                            </>
                        ) : (
                            <>
                                <ShieldCheck className="size-4 text-amber-500" />
                                {isEdit ? 'Edit Encrypted Secret Block' : 'Insert Encrypted Secret Block'}
                            </>
                        )}
                    </DialogTitle>
                    <DialogDescription>
                        {isUnlock
                            ? vaultStatus.configured
                                ? 'Unlock your local AES-256-GCM Vault to reveal, copy, or create inline secrets.'
                                : 'Set up your Vault passphrase in Settings before storing encrypted inline secrets.'
                            : 'Encrypted with your Vault key. Secret contents never enter search indexes, semantic embeddings, AI context, or default exports.'}
                    </DialogDescription>
                </DialogHeader>

                {isUnlock ? (
                    vaultStatus.configured ? (
                        <div className="space-y-3 py-1">
                            <div className="space-y-1.5">
                                <Label htmlFor="secret-vault-passphrase">
                                    {recoveryMode ? 'Recovery key' : 'Vault passphrase'}
                                </Label>
                                <Input
                                    id="secret-vault-passphrase"
                                    type="password"
                                    autoFocus
                                    autoComplete="off"
                                    value={passphrase}
                                    onChange={(e) => setPassphrase(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') void handleUnlock();
                                    }}
                                    placeholder={
                                        recoveryMode ? 'Paste recovery key…' : 'Enter Vault passphrase…'
                                    }
                                />
                            </div>
                            <button
                                type="button"
                                className="text-xs text-primary underline-offset-2 hover:underline"
                                onClick={() => setRecoveryMode((current) => !current)}
                            >
                                {recoveryMode ? 'Use Vault passphrase instead' : 'Use offline recovery key'}
                            </button>
                            {error && (
                                <p role="alert" className="text-xs text-danger">
                                    {error}
                                </p>
                            )}
                            <DialogFooter className="pt-2">
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={resetAndClose}
                                >
                                    Cancel
                                </Button>
                                <Button type="button" disabled={busy} onClick={() => void handleUnlock()}>
                                    {busy ? 'Unlocking…' : 'Unlock Vault'}
                                </Button>
                            </DialogFooter>
                        </div>
                    ) : (
                        <DialogFooter className="pt-3">
                            <Button type="button" variant="outline" onClick={resetAndClose}>
                                Cancel
                            </Button>
                            <Button
                                type="button"
                                onClick={() => {
                                    resetAndClose();
                                    onOpenSettingsVault();
                                }}
                            >
                                Open Vault Settings
                            </Button>
                        </DialogFooter>
                    )
                ) : (
                    <div className="space-y-3 py-1">
                        <div className="grid gap-3 sm:grid-cols-[1fr_170px]">
                            <div className="space-y-1.5">
                                <Label htmlFor="secret-block-label">Label</Label>
                                <Input
                                    id="secret-block-label"
                                    autoFocus
                                    value={label}
                                    onChange={(e) => setLabel(e.target.value)}
                                    placeholder="e.g. Production Database URL"
                                    maxLength={120}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="secret-block-kind">Category</Label>
                                <NativeSelect
                                    id="secret-block-kind"
                                    value={kind}
                                    onChange={(e) => setKind(e.target.value as SecretBlockKind)}
                                >
                                    {KIND_OPTIONS.map(([value, text]) => (
                                        <NativeSelectOption key={value} value={value}>
                                            {text}
                                        </NativeSelectOption>
                                    ))}
                                </NativeSelect>
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="secret-block-value">
                                {isEdit
                                    ? 'New secret value (optional — leave blank to keep existing)'
                                    : 'Secret content'}
                            </Label>
                            <Textarea
                                id="secret-block-value"
                                className="min-h-28 font-mono text-xs"
                                autoComplete="off"
                                spellCheck={false}
                                value={plaintext}
                                onChange={(e) => setPlaintext(e.target.value)}
                                placeholder={
                                    isEdit
                                        ? 'Leave empty to preserve the current encrypted secret…'
                                        : 'API_KEY=sk_live_...\nDATABASE_URL=postgres://...'
                                }
                            />
                        </div>

                        {error && (
                            <Alert variant="destructive">
                                <AlertTriangle className="size-4" />
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        )}

                        <DialogFooter className="pt-2">
                            <Button type="button" variant="outline" disabled={busy} onClick={resetAndClose}>
                                Cancel
                            </Button>
                            <Button type="button" disabled={busy} onClick={() => void handleSaveSecret()}>
                                {busy ? 'Encrypting…' : isEdit ? 'Save changes' : 'Encrypt & insert'}
                            </Button>
                        </DialogFooter>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
