import { BookOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';

interface NoteEmptyStateProps {
    onCreateNote: () => void;
}

/** Calm, utility-first empty canvas mirroring native desktop writing tools. */
export function NoteEmptyState({ onCreateNote }: NoteEmptyStateProps) {
    return (
        <div className="flex flex-1 flex-col items-center justify-center bg-card px-8 text-center">
            <div className="flex size-10 items-center justify-center rounded-lg border border-border/80 bg-surface-subtle/60 text-muted-foreground">
                <BookOpen className="size-4.5" strokeWidth={1.75} />
            </div>
            <h2 className="mt-4 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                No note selected
            </h2>
            <p className="mt-1 max-w-xs text-[12.5px] leading-relaxed text-muted-foreground">
                Select a note from the Explorer, or start a new decision, meeting log, or runbook.
            </p>
            <Button className="mt-4 h-8 gap-1.5 px-3 text-xs" size="sm" onClick={onCreateNote}>
                <Plus className="size-3.5" />
                New note
            </Button>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-border/60 pt-4 text-[11px] text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                    <Kbd>Ctrl+K</Kbd> Command palette
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <Kbd>/</Kbd> Templates &amp; blocks
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <Kbd>@</Kbd> Contacts &amp; dates
                </span>
            </div>
        </div>
    );
}
