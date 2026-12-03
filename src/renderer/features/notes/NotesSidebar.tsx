import { Archive, BookOpen, FolderKanban, Plus, X } from 'lucide-react';
import type { BulkActionResult, NoteRecord } from '@shared/contracts';
import { BulkActionBar } from '@/components/shared/BulkActionBar';
import { PageControls } from '@/components/shared/PageControls';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { VirtualList } from '@/components/shared/VirtualList';
import { Button } from '@/components/ui/button';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { NoteListCard } from './NoteListCard';

const noteItemKey = (note: NoteRecord): string => note.id;

interface NotesSidebarProps {
    notes: NoteRecord[];
    total: number;
    offset: number;
    pageSize: number;
    loading: boolean;
    selectedId: string | null;
    checkedIds?: string[] | undefined;
    showArchived?: boolean | undefined;
    filter: string;
    filterProjectId: string;
    projectNames: Record<string, string>;
    onCreateNote: () => void;
    onToggleArchived?: (() => void) | undefined;
    onToggleCheck?: ((id: string, shiftKey: boolean) => void) | undefined;
    onSelectAllVisible?: (() => void) | undefined;
    onClearChecks?: (() => void) | undefined;
    onBulkExecuted?: ((result: BulkActionResult) => Promise<void>) | undefined;
    onBulkError?: ((message: string) => void) | undefined;
    onFilterChange: (next: string) => void;
    onClearProjectFilter: () => void;
    onSelectNote: (id: string) => void;
    onPageChange: (nextOffset: number) => void;
}

/**
 * Filterable, paginated, virtualized Notes sidebar list.
 */
export function NotesSidebar({
    notes,
    total,
    offset,
    pageSize,
    loading,
    selectedId,
    checkedIds = [],
    showArchived = false,
    filter,
    filterProjectId,
    projectNames,
    onCreateNote,
    onToggleArchived,
    onToggleCheck,
    onSelectAllVisible,
    onClearChecks,
    onBulkExecuted,
    onBulkError,
    onFilterChange,
    onClearProjectFilter,
    onSelectNote,
    onPageChange,
}: NotesSidebarProps) {
    const visibleUnlockedIds = notes.filter((n) => !n.locked).map((n) => n.id);
    return (
        <aside className="notes-sidebar flex h-full w-full min-h-0 flex-col border-r border-border">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3.5">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <h1 className="workspace-page-title text-xl leading-none">Notes</h1>
                        <span className="inline-flex h-5 items-center rounded-md border border-border/60 bg-surface-subtle/80 px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                            {total}
                        </span>
                    </div>
                </div>
                <div className="flex items-center gap-1.5">
                    {onToggleArchived && (
                        <Button
                            size="icon"
                            variant={showArchived ? 'secondary' : 'ghost'}
                            className="size-8 shrink-0 rounded-lg"
                            aria-pressed={showArchived}
                            onClick={onToggleArchived}
                            aria-label={showArchived ? 'Hide archived notes' : 'Show archived notes'}
                            title={showArchived ? 'Showing archived notes' : 'Show archived notes'}
                        >
                            <Archive className="size-3.5" aria-hidden="true" />
                        </Button>
                    )}
                    <Button
                        size="icon"
                        variant="outline"
                        className="size-8 shrink-0 rounded-lg border-border/80 bg-card/90 shadow-[var(--shadow-xs)] hover:bg-surface-hover"
                        onClick={onCreateNote}
                        aria-label="Create note"
                        title="Create note"
                    >
                        <Plus className="size-4 text-primary" aria-hidden="true" />
                    </Button>
                </div>
            </div>
            <div className="space-y-2 border-b border-border/50 px-3.5 py-2.5">
                <SearchFilterInput
                    aria-label="Filter notes by title or contents"
                    clearLabel="Clear note filter"
                    value={filter}
                    onValueChange={onFilterChange}
                    placeholder="Filter notes…"
                />
                {filterProjectId && (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/[0.06] px-2.5 py-1 text-xs">
                        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                            <FolderKanban className="size-3 shrink-0 text-primary" aria-hidden="true" />
                            <span className="truncate">
                                {projectNames[filterProjectId] ?? 'Project filter'}
                            </span>
                        </span>
                        <button
                            type="button"
                            aria-label="Clear project filter"
                            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
                            onClick={onClearProjectFilter}
                        >
                            <X className="size-3" aria-hidden="true" />
                        </button>
                    </div>
                )}
            </div>
            {checkedIds.length > 0 && onSelectAllVisible && onClearChecks && onBulkExecuted && (
                <div className="border-b border-border/60 px-3 py-2">
                    <BulkActionBar
                        compact
                        entityKind="note"
                        selectedIds={checkedIds}
                        visibleIds={visibleUnlockedIds}
                        showingArchived={showArchived}
                        onSelectAll={onSelectAllVisible}
                        onClear={onClearChecks}
                        onExecuted={onBulkExecuted}
                        onError={(msg) => onBulkError?.(msg)}
                    />
                </div>
            )}
            {loading ? (
                <div
                    role="status"
                    aria-label="Loading notes"
                    className="min-h-0 flex-1 space-y-2.5 px-3 py-3"
                >
                    {Array.from({ length: 5 }).map((_, index) => (
                        <div
                            key={index}
                            className="space-y-2 rounded-xl border border-border/70 bg-card/70 p-3.5"
                        >
                            <Skeleton className="h-4 w-2/3" />
                            <Skeleton className="h-3.5 w-full" />
                            <Skeleton className="h-3.5 w-1/3" />
                        </div>
                    ))}
                </div>
            ) : (
                <VirtualList
                    items={notes}
                    itemKey={noteItemKey}
                    itemHeight={116}
                    label="Workspace notes"
                    className="min-h-0 flex-1 px-3 py-2.5"
                    empty={
                        <Empty className="border-none px-3 py-10">
                            <EmptyHeader>
                                <EmptyMedia variant="icon">
                                    <BookOpen className="size-4" />
                                </EmptyMedia>
                                <EmptyTitle className="text-sm">No matching notes</EmptyTitle>
                            </EmptyHeader>
                        </Empty>
                    }
                    renderItem={(note) => (
                        <NoteListCard
                            note={note}
                            selected={selectedId === note.id}
                            checked={checkedIds.includes(note.id)}
                            projectName={note.projectId ? (projectNames[note.projectId] ?? 'Project') : null}
                            onSelect={() => onSelectNote(note.id)}
                            onToggleCheck={onToggleCheck}
                        />
                    )}
                />
            )}
            <PageControls
                offset={offset}
                limit={pageSize}
                total={total}
                disabled={loading}
                className="border-t border-border px-3 py-2"
                onPageChange={onPageChange}
            />
        </aside>
    );
}
