import { useState } from 'react';
import { ChevronDown, ChevronRight, FileCheck2 } from 'lucide-react';
import type { NoteLifecycleStatus, NoteRecord } from '@shared/contracts';
import { cn } from '@/lib/utils';

const STATUS_LABEL: Record<NoteLifecycleStatus, string> = {
    active: 'Active',
    proposed: 'Proposed',
    accepted: 'Accepted',
    superseded: 'Superseded',
    deprecated: 'Deprecated',
    resolved: 'Resolved',
};

/**
 * Quiet, collapsible hairline strip surfacing a note's Recall Memory Card
 * (summary, key facts, search terms, lifecycle status, staleness) without cluttering prose.
 */
export function NoteMemoryCardStrip({ note }: { note: NoteRecord }) {
    const [open, setOpen] = useState(false);
    const hasCard = Boolean(
        note.aiSummary ||
        (note.aiKeyFacts && note.aiKeyFacts.length > 0) ||
        (note.aiSearchTerms && note.aiSearchTerms.length > 0) ||
        (note.lifecycleStatus && note.lifecycleStatus !== 'active'),
    );
    if (!hasCard || note.locked) return null;

    const status = note.lifecycleStatus ?? 'active';
    const statusDot =
        status === 'accepted' || status === 'resolved'
            ? 'bg-success'
            : status === 'superseded' || status === 'deprecated'
              ? 'bg-warning'
              : 'bg-muted-foreground/50';

    return (
        <div className="mb-4 rounded-lg border border-border/75 bg-surface-subtle/35">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-surface-hover/50"
            >
                <span className="flex min-w-0 items-center gap-2">
                    {open ? (
                        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <FileCheck2 className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate font-medium text-foreground/90">
                        {note.aiSummary || 'Recall index metadata'}
                    </span>
                </span>
                <span className="flex shrink-0 items-center gap-2.5 text-[11px] text-muted-foreground">
                    {note.metaStale && (
                        <span className="inline-flex items-center gap-1 text-warning-foreground">
                            <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                            Stale
                        </span>
                    )}
                    {status !== 'active' && (
                        <span className="inline-flex items-center gap-1">
                            <span aria-hidden="true" className={cn('size-1.5 rounded-full', statusDot)} />
                            {STATUS_LABEL[status]}
                        </span>
                    )}
                </span>
            </button>
            {open && (
                <div className="space-y-2.5 border-t border-border/65 px-3 py-2.5 text-xs">
                    {note.aiKeyFacts && note.aiKeyFacts.length > 0 && (
                        <div className="space-y-1">
                            <p className="text-[11px] font-medium text-muted-foreground">Key facts</p>
                            <ul className="list-disc space-y-0.5 pl-4 text-foreground/85">
                                {note.aiKeyFacts.map((fact, idx) => (
                                    <li key={idx}>{fact}</li>
                                ))}
                            </ul>
                        </div>
                    )}
                    {note.aiSearchTerms && note.aiSearchTerms.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                            <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                                Keywords
                            </span>
                            {note.aiSearchTerms.map((term) => (
                                <span
                                    key={term}
                                    className="rounded border border-border/70 bg-card px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground"
                                >
                                    {term}
                                </span>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
