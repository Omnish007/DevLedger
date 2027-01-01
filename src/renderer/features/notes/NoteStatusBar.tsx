import { useMemo } from 'react';
import { History, Lock, Pin, ShieldAlert } from 'lucide-react';
import { stripHtmlToPlainText } from '@domain/html-text';
import { scanForPlaintextSecrets } from '@domain/secret-scanner';
import type { NoteRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';

interface NoteStatusBarProps {
    note: NoteRecord;
    content: string;
    onOpenVersions: () => void;
}

/** Calm 32px editor footer strip showing word count, reading time, version, and secret-leak guard. */
export function NoteStatusBar({ note, content, onOpenVersions }: NoteStatusBarProps) {
    const stats = useMemo(() => {
        if (note.locked) return { words: 0, readMins: 0, leaks: 0 };
        const plain = stripHtmlToPlainText(content);
        const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
        const readMins = words === 0 ? 0 : Math.max(1, Math.ceil(words / 220));
        const leaks = scanForPlaintextSecrets(plain).length;
        return { words, readMins, leaks };
    }, [note.locked, content]);

    return (
        <footer className="flex h-8 shrink-0 items-center justify-between gap-3 border-t border-border/75 bg-card px-5 text-[11px] text-muted-foreground sm:px-6">
            <div className="flex min-w-0 items-center gap-3 tabular-nums">
                {note.locked ? (
                    <span className="inline-flex items-center gap-1 text-warning-foreground">
                        <Lock className="size-3" />
                        Encrypted in Vault
                    </span>
                ) : (
                    <>
                        <span>
                            {stats.words} {stats.words === 1 ? 'word' : 'words'}
                        </span>
                        {stats.readMins > 0 && (
                            <>
                                <span className="opacity-35">·</span>
                                <span>{stats.readMins} min read</span>
                            </>
                        )}
                        {note.isPinned && (
                            <>
                                <span className="opacity-35">·</span>
                                <span className="inline-flex items-center gap-1 text-foreground/80">
                                    <Pin className="size-2.5" />
                                    Pinned
                                </span>
                            </>
                        )}
                        {stats.leaks > 0 && (
                            <span className="inline-flex items-center gap-1 font-medium text-danger">
                                <ShieldAlert className="size-3" />
                                {stats.leaks} probable secret{stats.leaks > 1 ? 's' : ''} detected — move to
                                Vault block
                            </span>
                        )}
                    </>
                )}
            </div>
            {!note.locked && (
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={onOpenVersions}
                    className="h-6 gap-1 px-1.5 text-[11px] font-medium text-muted-foreground tabular-nums hover:text-foreground"
                >
                    <History className="size-3" />
                    <span>v{note.contentVersion ?? 1}</span>
                </Button>
            )}
        </footer>
    );
}
