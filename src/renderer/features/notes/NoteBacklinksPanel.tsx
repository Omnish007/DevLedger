import { useEffect, useState } from 'react';
import {
    ArrowUpRight,
    ChevronDown,
    ChevronRight,
    CornerDownLeft,
    FileText,
    FolderKanban,
    ListTodo,
    NotebookPen,
    Users,
} from 'lucide-react';
import type {
    EntityLinkRecord,
    EntityType,
    RecordSummary,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { targetFromRecord } from '@/lib/navigation';

const ICON_BY_ENTITY: Record<EntityType, typeof FolderKanban> = {
    project: FolderKanban,
    note: NotebookPen,
    task: ListTodo,
    document: FileText,
    contact: Users,
};

interface NoteBacklinksPanelProps {
    noteId: string | null;
    locked: boolean;
    refreshToken: string;
    onNavigate: (target: WorkspaceNavigationTarget) => void;
    onOpenInspector: () => void;
}

/**
 * Compact collapsible "Referenced by" backlinks panel shown below active notes.
 */
export function NoteBacklinksPanel({
    noteId,
    locked,
    refreshToken,
    onNavigate,
    onOpenInspector,
}: NoteBacklinksPanelProps) {
    const [open, setOpen] = useState(true);
    const [incoming, setIncoming] = useState<EntityLinkRecord[]>([]);
    const [summaries, setSummaries] = useState<Record<string, RecordSummary>>({});

    useEffect(() => {
        if (!noteId || locked) {
            setIncoming([]);
            setSummaries({});
            return;
        }
        let active = true;
        void (async () => {
            try {
                const page = await window.devLedger.operations.listLinksPage('note', noteId, {
                    limit: 50,
                    offset: 0,
                });
                if (!active) return;
                const backlinks = page.items.filter((link) => link.direction === 'incoming');
                setIncoming(backlinks);
                if (backlinks.length > 0) {
                    const resolved = await window.devLedger.operations.resolveRecordSummaries(
                        backlinks.map((link) => ({ type: link.sourceType, id: link.sourceId })),
                    );
                    if (active) setSummaries(resolved);
                } else {
                    setSummaries({});
                }
            } catch {
                if (active) setIncoming([]);
            }
        })();
        return () => {
            active = false;
        };
    }, [noteId, locked, refreshToken]);

    if (!noteId || locked) return null;

    return (
        <section
            aria-label="Referenced by backlinks"
            className="mt-6 rounded-xl border border-border/75 bg-surface-subtle/35 px-3.5 py-2.5 text-xs"
        >
            <div className="flex items-center justify-between gap-2">
                <button
                    type="button"
                    onClick={() => setOpen((value) => !value)}
                    className="inline-flex items-center gap-1.5 font-medium text-foreground"
                >
                    {open ? (
                        <ChevronDown className="size-3.5 text-muted-foreground" />
                    ) : (
                        <ChevronRight className="size-3.5 text-muted-foreground" />
                    )}
                    <CornerDownLeft className="size-3 text-muted-foreground" />
                    <span>Referenced by ({incoming.length})</span>
                </button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    onClick={onOpenInspector}
                >
                    All connections
                </Button>
            </div>
            {open && (
                <div className="mt-2">
                    {incoming.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                            No other records reference this note yet. Mention it with <code>@</code> or link
                            it from a task or project.
                        </p>
                    ) : (
                        <div className="flex flex-wrap gap-1.5">
                            {incoming.map((link) => {
                                const summary = summaries[`${link.sourceType}:${link.sourceId}`];
                                const Icon = ICON_BY_ENTITY[link.sourceType];
                                return (
                                    <button
                                        key={link.id}
                                        type="button"
                                        onClick={() =>
                                            onNavigate(
                                                targetFromRecord(
                                                    link.sourceType,
                                                    link.sourceId,
                                                    summary?.projectId,
                                                ),
                                            )
                                        }
                                        className="inline-flex max-w-xs items-center gap-1.5 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-left transition-colors hover:border-primary/40 hover:bg-accent/50"
                                    >
                                        <Icon className="size-3 shrink-0 text-muted-foreground" />
                                        <span className="truncate font-medium text-foreground">
                                            {summary?.title ?? `${link.sourceType} record`}
                                        </span>
                                        <span className="shrink-0 rounded bg-surface-subtle px-1 py-0.5 text-[10px] text-muted-foreground">
                                            {link.relationship}
                                        </span>
                                        <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </section>
    );
}
