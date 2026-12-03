import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound, LockKeyhole, Pencil, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import type { SecretBlockKind } from '@shared/contracts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn, friendlyError } from '@/lib/utils';
import { SECRET_KIND_LABELS, useSecretBlockVault } from './secret-block-context';

const AUTO_MASK_SECONDS = 30;

export function SecretBlockView({ node, selected, deleteNode }: ReactNodeViewProps) {
    const secretId = typeof node.attrs['secretId'] === 'string' ? node.attrs['secretId'] : '';
    const label = typeof node.attrs['label'] === 'string' ? node.attrs['label'] : 'Encrypted Secret';
    const rawKind = typeof node.attrs['kind'] === 'string' ? node.attrs['kind'] : 'generic';
    const kind = (rawKind in SECRET_KIND_LABELS ? rawKind : 'generic') as SecretBlockKind;

    const { noteId, vaultStatus, onOpenUnlockModal, onEditSecret, onSecretMutated } = useSecretBlockVault();

    const [plaintext, setPlaintext] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [copied, setCopied] = useState(false);
    const [confirmRemove, setConfirmRemove] = useState(false);
    const [secondsLeft, setSecondsLeft] = useState(0);
    const [error, setError] = useState('');
    const copiedTimerRef = useRef<number | null>(null);

    const clearRevealed = useCallback(() => {
        setPlaintext(null);
        setSecondsLeft(0);
    }, []);

    // Never keep decrypted secret plaintext across vault lock, auto-lock, note switches, or unmount.
    useEffect(() => {
        if (!vaultStatus.unlocked) {
            clearRevealed();
        }
    }, [vaultStatus.unlocked, clearRevealed]);

    useEffect(() => {
        clearRevealed();
        setError('');
        setConfirmRemove(false);
    }, [noteId, secretId, clearRevealed]);

    useEffect(() => {
        if (typeof window.devLedger?.vault?.onAutoLock !== 'function') return undefined;
        return window.devLedger.vault.onAutoLock(() => {
            clearRevealed();
        });
    }, [clearRevealed]);

    useEffect(() => {
        return () => {
            setPlaintext(null);
            if (copiedTimerRef.current !== null) {
                window.clearTimeout(copiedTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (plaintext === null || secondsLeft <= 0) return undefined;
        const timer = window.setInterval(() => {
            setSecondsLeft((prev) => {
                if (prev <= 1) {
                    setPlaintext(null);
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);
        return () => window.clearInterval(timer);
    }, [plaintext, secondsLeft]);

    async function handleToggleReveal() {
        if (plaintext !== null) {
            clearRevealed();
            return;
        }
        if (!secretId || !vaultStatus.unlocked) return;
        setLoading(true);
        setError('');
        try {
            const revealed = await window.devLedger.notes.secrets.reveal(secretId);
            setPlaintext(revealed.plaintext);
            setSecondsLeft(AUTO_MASK_SECONDS);
        } catch (caught) {
            setError(friendlyError(caught, 'Secret could not be decrypted.'));
        } finally {
            setLoading(false);
        }
    }

    async function handleCopy() {
        if (!secretId || !vaultStatus.unlocked) return;
        setError('');
        try {
            const result = await window.devLedger.notes.secrets.copy(secretId);
            setCopied(true);
            if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
            copiedTimerRef.current = window.setTimeout(() => setCopied(false), 1800);
            toast.success(`Secret copied · clears in ${result.clearAfterSeconds}s`, {
                description: result.disclaimer,
            });
        } catch (caught) {
            setError(friendlyError(caught, 'Secret could not be copied.'));
        }
    }

    async function handleRemove() {
        if (!secretId) {
            deleteNode();
            return;
        }
        setError('');
        try {
            await window.devLedger.notes.secrets.remove(secretId);
            clearRevealed();
            deleteNode();
            onSecretMutated?.();
            toast.success('Encrypted secret block removed');
        } catch (caught) {
            setError(friendlyError(caught, 'Secret block could not be removed.'));
        }
    }

    const kindLabel = SECRET_KIND_LABELS[kind];
    const unlocked = vaultStatus.unlocked;

    return (
        <NodeViewWrapper
            as="div"
            data-type="secret-block"
            data-secret-id={secretId}
            data-kind={kind}
            data-label={label}
            contentEditable={false}
            className={cn(
                'my-3 rounded-xl border bg-muted/35 p-3.5 transition-shadow select-none',
                unlocked ? 'border-amber-500/35' : 'border-border/80',
                selected && 'ring-2 ring-ring/60',
            )}
        >
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                    <div
                        className={cn(
                            'flex size-7 shrink-0 items-center justify-center rounded-lg border',
                            unlocked
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                                : 'border-border/70 bg-background text-muted-foreground',
                        )}
                    >
                        {unlocked ? (
                            <ShieldCheck className="size-3.5" />
                        ) : (
                            <LockKeyhole className="size-3.5" />
                        )}
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-foreground">
                                {label}
                            </span>
                            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                                {kindLabel}
                            </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                            {unlocked
                                ? 'AES-256-GCM encrypted in Vault · excluded from search, AI, and exports'
                                : vaultStatus.configured
                                  ? 'Vault locked — unlock Vault to reveal, copy, or edit'
                                  : 'Vault not configured — set up Vault in Settings'}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                    {!unlocked ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2.5 text-xs"
                            onClick={onOpenUnlockModal}
                        >
                            <KeyRound className="mr-1 size-3" />
                            {vaultStatus.configured ? 'Unlock Vault' : 'Set up Vault'}
                        </Button>
                    ) : (
                        <>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={loading || !secretId}
                                onClick={() => void handleToggleReveal()}
                            >
                                {plaintext !== null ? (
                                    <>
                                        <EyeOff className="mr-1 size-3" />
                                        Hide ({secondsLeft}s)
                                    </>
                                ) : (
                                    <>
                                        <Eye className="mr-1 size-3" />
                                        {loading ? 'Decrypting…' : 'Reveal'}
                                    </>
                                )}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                disabled={!secretId}
                                onClick={() => void handleCopy()}
                            >
                                {copied ? (
                                    <>
                                        <Check className="mr-1 size-3 text-emerald-500" />
                                        Copied
                                    </>
                                ) : (
                                    <>
                                        <Copy className="mr-1 size-3" />
                                        Copy
                                    </>
                                )}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                aria-label={`Edit secret ${label}`}
                                onClick={() =>
                                    onEditSecret({
                                        id: secretId,
                                        noteId,
                                        label,
                                        kind,
                                        createdAt: '',
                                        updatedAt: '',
                                    })
                                }
                            >
                                <Pencil className="size-3" />
                            </Button>
                            {confirmRemove ? (
                                <>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="destructive"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => void handleRemove()}
                                    >
                                        Confirm
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => setConfirmRemove(false)}
                                    >
                                        Cancel
                                    </Button>
                                </>
                            ) : (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2 text-xs text-muted-foreground hover:text-danger"
                                    aria-label={`Remove secret ${label}`}
                                    onClick={() => setConfirmRemove(true)}
                                >
                                    <Trash2 className="size-3" />
                                </Button>
                            )}
                        </>
                    )}
                </div>
            </div>

            {unlocked && (
                <div className="mt-2.5 rounded-lg border border-border/70 bg-background/80 px-3 py-2">
                    {plaintext !== null ? (
                        <pre className="max-h-48 overflow-auto font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-foreground select-text">
                            {plaintext}
                        </pre>
                    ) : (
                        <div className="font-mono text-xs tracking-widest text-muted-foreground">
                            ••••••••••••••••••••••••
                        </div>
                    )}
                </div>
            )}

            {error && (
                <p role="alert" className="mt-2 text-xs text-danger">
                    {error}
                </p>
            )}
        </NodeViewWrapper>
    );
}
