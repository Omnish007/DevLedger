import { useEffect, useState } from 'react';
import { History, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { stripHtmlToPlainText } from '@domain/html-text';
import type { NoteRecord, NoteVersionRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { formatRelative, friendlyError } from '@/lib/utils';

interface NoteVersionHistoryDrawerProps {
    open: boolean;
    noteId: string | null;
    noteTitle: string;
    onOpenChange: (open: boolean) => void;
    onRestored: (note: NoteRecord) => void;
}

/** Shows immutable note_versions snapshots so any human or MCP edit is 1-click reversible. */
export function NoteVersionHistoryDrawer({
    open,
    noteId,
    noteTitle,
    onOpenChange,
    onRestored,
}: NoteVersionHistoryDrawerProps) {
    const [versions, setVersions] = useState<NoteVersionRecord[]>([]);
    const [loading, setLoading] = useState(false);
    const [restoring, setRestoring] = useState<number | null>(null);

    useEffect(() => {
        if (!open || !noteId) return;
        let active = true;
        setLoading(true);
        void window.devLedger.notes
            .listVersions(noteId, 30)
            .then((list) => {
                if (active) setVersions(list);
            })
            .catch((err) => {
                if (active) toast.error(friendlyError(err, 'Version history could not be loaded.'));
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [open, noteId]);

    async function handleRestore(versionNumber: number) {
        if (!noteId) return;
        setRestoring(versionNumber);
        try {
            const restored = await window.devLedger.notes.restoreVersion(noteId, versionNumber);
            toast.success(`Restored version v${versionNumber}.`);
            onRestored(restored);
            onOpenChange(false);
        } catch (err) {
            toast.error(friendlyError(err, 'Could not restore note version.'));
        } finally {
            setRestoring(null);
        }
    }

    return (
        <Sheet open={open && Boolean(noteId)} onOpenChange={onOpenChange}>
            <SheetContent className="w-full overflow-y-auto sm:max-w-md">
                <SheetHeader className="pr-6">
                    <SheetTitle className="flex items-center gap-2 text-base">
                        <History className="size-4 text-muted-foreground" />
                        <span>Version history</span>
                    </SheetTitle>
                    <SheetDescription className="truncate">
                        {noteTitle || 'Untitled note'} — snapshots created before every human or MCP edit.
                    </SheetDescription>
                </SheetHeader>
                <div className="mt-5 space-y-2">
                    {loading ? (
                        <div className="space-y-2.5" role="status" aria-label="Loading note versions">
                            {Array.from({ length: 4 }).map((_, i) => (
                                <div key={i} className="space-y-2 rounded-lg border border-border/70 p-3">
                                    <div className="flex items-center justify-between">
                                        <Skeleton className="h-3.5 w-20 rounded-sm" />
                                        <Skeleton className="h-6 w-16 rounded-md" />
                                    </div>
                                    <Skeleton className="h-3 w-full rounded-sm" />
                                </div>
                            ))}
                        </div>
                    ) : versions.length === 0 ? (
                        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                            No earlier snapshots yet. Edit this note to record a revision.
                        </p>
                    ) : (
                        versions.map((ver) => (
                            <div
                                key={ver.id}
                                className="space-y-1.5 rounded-lg border border-border/75 bg-card p-3 transition-colors hover:border-border"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 text-xs">
                                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums">
                                            v{ver.contentVersion}
                                        </span>
                                        <span className="text-muted-foreground">
                                            {formatRelative(ver.createdAt)}
                                        </span>
                                    </div>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 gap-1 px-2 text-[11px]"
                                        disabled={restoring !== null}
                                        onClick={() => void handleRestore(ver.contentVersion)}
                                    >
                                        <RotateCcw className="size-3" />
                                        Restore
                                    </Button>
                                </div>
                                <p className="truncate text-xs font-medium text-foreground">{ver.title}</p>
                                <p className="line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                                    {stripHtmlToPlainText(ver.content) || 'Empty note'}
                                </p>
                            </div>
                        ))
                    )}
                </div>
            </SheetContent>
        </Sheet>
    );
}
