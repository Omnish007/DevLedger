import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, BookOpen, FolderKanban, FolderTree, List, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import type { BulkActionResult, NoteFolderRecord, NoteRecord } from '@shared/contracts';
import { BulkActionBar } from '@/components/shared/BulkActionBar';
import { PageControls } from '@/components/shared/PageControls';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { VirtualList } from '@/components/shared/VirtualList';
import { Button } from '@/components/ui/button';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { NotesExplorerSkeleton, NotesListSkeleton } from '@/components/shared/PageSkeletons';
import { friendlyError } from '@/lib/utils';
import { NoteListCard } from './NoteListCard';
import { NoteMoveDialog } from './NoteMoveDialog';
import { NotesExplorerTree } from './NotesExplorerTree';

const noteItemKey = (note: NoteRecord): string => note.id;

export function upsertNoteSorted(list: NoteRecord[], updated: NoteRecord): NoteRecord[] {
    return list
        .map((n) => (n.id === updated.id ? updated : n))
        .sort(
            (a, b) =>
                Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) ||
                b.updatedAt.localeCompare(a.updatedAt),
        );
}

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
    onCreateNote: (target?: { projectId?: string | null; folderId?: string | null }) => void;
    onToggleArchived?: (() => void) | undefined;
    onToggleCheck?: ((id: string, shiftKey: boolean) => void) | undefined;
    onSelectAllVisible?: (() => void) | undefined;
    onClearChecks?: (() => void) | undefined;
    onBulkExecuted?: ((result: BulkActionResult) => Promise<void>) | undefined;
    onBulkError?: ((message: string) => void) | undefined;
    onFilterChange: (next: string) => void;
    onClearProjectFilter: () => void;
    onSelectNote: (id: string) => void;
    onNoteUpdated?: ((note: NoteRecord) => void) | undefined;
    onPageChange: (nextOffset: number) => void;
}

/**
 * Notes sidebar supporting both VS Code/Obsidian-style Explorer Tree (default)
 * and the paginated flat List view.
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
    onNoteUpdated,
    onPageChange,
}: NotesSidebarProps) {
    const [viewMode, setViewMode] = useState<'tree' | 'list'>(() => {
        try {
            return window.localStorage.getItem('devledger:notesViewMode') === 'list' ? 'list' : 'tree';
        } catch {
            return 'tree';
        }
    });
    const [folders, setFolders] = useState<NoteFolderRecord[]>([]);
    const [moveTargetNote, setMoveTargetNote] = useState<NoteRecord | null>(null);
    const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => {
        try {
            const raw = window.localStorage.getItem('devledger:notesTreeExpanded');
            const parsed = raw ? (JSON.parse(raw) as string[]) : ['section:pinned'];
            return new Set(parsed);
        } catch {
            return new Set(['section:pinned']);
        }
    });

    const foldersReqRef = useRef(0);
    const loadFolders = useCallback(async () => {
        const requestId = ++foldersReqRef.current;
        try {
            const list = await window.devLedger.folders.list();
            if (requestId === foldersReqRef.current) setFolders(list);
        } catch {
            /* Graceful fallback when folder API is unavailable in isolated tests. */
        }
    }, []);

    useEffect(() => {
        void loadFolders();
        return () => {
            foldersReqRef.current += 1;
        };
    }, [loadFolders]);

    const pinnedCount = notes.filter((n) => n.isPinned && !n.locked && !n.archivedAt).length;
    const prevPinnedCountRef = useRef(pinnedCount);
    useEffect(() => {
        if (pinnedCount > prevPinnedCountRef.current) {
            setExpandedKeys((prev) =>
                prev.has('section:pinned') ? prev : new Set([...prev, 'section:pinned']),
            );
        }
        prevPinnedCountRef.current = pinnedCount;
    }, [pinnedCount]);

    const toggleViewMode = (mode: 'tree' | 'list') => {
        setViewMode(mode);
        try {
            window.localStorage.setItem('devledger:notesViewMode', mode);
        } catch {
            /* Ignore storage restrictions. */
        }
    };

    const toggleExpand = (key: string) => {
        setExpandedKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            try {
                window.localStorage.setItem('devledger:notesTreeExpanded', JSON.stringify([...next]));
            } catch {
                /* Ignore storage restrictions. */
            }
            return next;
        });
    };

    async function handleCreateFolder(target: { projectId: string | null; parentId: string | null }) {
        const name = window.prompt('New folder name');
        if (!name?.trim()) return;
        try {
            const created = await window.devLedger.folders.create({ ...target, name: name.trim() });
            setExpandedKeys((prev) => {
                const next = new Set(prev);
                if (target.projectId) next.add(`project:${target.projectId}`);
                if (target.parentId) next.add(`folder:${target.parentId}`);
                next.add(`folder:${created.id}`);
                return next;
            });
            await loadFolders();
        } catch (err) {
            toast.error(friendlyError(err, 'Folder could not be created.'));
        }
    }

    async function handleRenameFolder(folder: NoteFolderRecord) {
        const name = window.prompt('Rename folder', folder.name);
        if (!name?.trim() || name.trim() === folder.name) return;
        try {
            await window.devLedger.folders.rename(folder.id, name.trim());
            await loadFolders();
        } catch (err) {
            toast.error(friendlyError(err, 'Folder could not be renamed.'));
        }
    }

    async function handleDeleteFolder(folder: NoteFolderRecord) {
        try {
            await window.devLedger.folders.remove(folder.id, 'reparent_notes');
            toast.success(`Deleted folder “${folder.name}” (notes moved up safely).`);
            await loadFolders();
        } catch (err) {
            toast.error(friendlyError(err, 'Folder could not be deleted.'));
        }
    }

    async function handleMoveNote(
        noteId: string,
        target: { projectId: string | null; folderId: string | null },
    ) {
        const current = notes.find((n) => n.id === noteId);
        if (
            current &&
            (current.projectId ?? null) === (target.projectId ?? null) &&
            (current.folderId ?? null) === (target.folderId ?? null)
        ) {
            return;
        }
        try {
            const updated = await window.devLedger.notes.move(noteId, target);
            setExpandedKeys((prev) => {
                const next = new Set(prev);
                if (target.projectId) next.add(`project:${target.projectId}`);
                if (target.folderId) next.add(`folder:${target.folderId}`);
                return next;
            });
            onNoteUpdated?.(updated);
            toast.success('Note moved.');
        } catch (err) {
            toast.error(friendlyError(err, 'Note could not be moved.'));
        }
    }

    async function handleMoveFolder(
        folderId: string,
        target: { projectId: string | null; parentId: string | null },
    ) {
        const current = folders.find((f) => f.id === folderId);
        if (
            current &&
            (current.projectId ?? null) === (target.projectId ?? null) &&
            (current.parentId ?? null) === (target.parentId ?? null)
        ) {
            return;
        }
        try {
            await window.devLedger.folders.move(folderId, target);
            await loadFolders();
        } catch (err) {
            toast.error(friendlyError(err, 'Folder could not be moved.'));
        }
    }

    async function handleTogglePin(note: NoteRecord) {
        try {
            const updated = await window.devLedger.notes.pin(note.id, !note.isPinned);
            if (updated.isPinned) {
                setExpandedKeys((prev) => {
                    if (prev.has('section:pinned')) return prev;
                    const next = new Set(prev);
                    next.add('section:pinned');
                    try {
                        window.localStorage.setItem('devledger:notesTreeExpanded', JSON.stringify([...next]));
                    } catch {
                        /* Ignore storage restrictions. */
                    }
                    return next;
                });
            }
            onNoteUpdated?.(updated);
        } catch (err) {
            toast.error(friendlyError(err, 'Could not update pin state.'));
        }
    }

    const visibleUnlockedIds = notes.filter((n) => !n.locked).map((n) => n.id);
    const showingTree = viewMode === 'tree';

    return (
        <aside className="notes-sidebar flex h-full w-full min-h-0 flex-col border-r border-border">
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-3.5">
                <div className="min-w-0">
                    <div className="flex items-center gap-2">
                        <h1 className="workspace-page-title text-[19px] leading-none">Notes</h1>
                        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                            {total}
                        </span>
                    </div>
                </div>
                <div className="flex items-center gap-1">
                    <Button
                        size="icon"
                        variant={viewMode === 'tree' ? 'secondary' : 'ghost'}
                        className="size-8 shrink-0 rounded-lg"
                        onClick={() => toggleViewMode(viewMode === 'tree' ? 'list' : 'tree')}
                        aria-label={
                            viewMode === 'tree' ? 'Switch to flat list view' : 'Switch to explorer tree view'
                        }
                        title={viewMode === 'tree' ? 'Explorer tree view' : 'Flat list view'}
                    >
                        {viewMode === 'tree' ? (
                            <FolderTree className="size-3.5" />
                        ) : (
                            <List className="size-3.5" />
                        )}
                    </Button>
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
                        className="size-8 shrink-0 rounded-lg border-border/75 bg-card shadow-none hover:bg-surface-hover"
                        onClick={() => onCreateNote()}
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
                viewMode === 'tree' ? (
                    <NotesExplorerSkeleton />
                ) : (
                    <NotesListSkeleton count={5} />
                )
            ) : showingTree ? (
                <NotesExplorerTree
                    notes={notes}
                    folders={folders}
                    projectNames={projectNames}
                    selectedId={selectedId}
                    expandedKeys={expandedKeys}
                    searchQuery={filter}
                    onToggleExpand={toggleExpand}
                    onSelectNote={onSelectNote}
                    onCreateNote={(target) => onCreateNote(target)}
                    onCreateFolder={(target) => void handleCreateFolder(target)}
                    onRenameFolder={(folder) => void handleRenameFolder(folder)}
                    onDeleteFolder={(folder) => void handleDeleteFolder(folder)}
                    onMoveNote={(noteId, target) => void handleMoveNote(noteId, target)}
                    onMoveFolder={(folderId, target) => void handleMoveFolder(folderId, target)}
                    onRequestMoveDialog={(note) => setMoveTargetNote(note)}
                    onTogglePin={(note) => void handleTogglePin(note)}
                />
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
            <NoteMoveDialog
                note={moveTargetNote}
                projectNames={projectNames}
                folders={folders}
                onClose={() => setMoveTargetNote(null)}
                onConfirm={(noteId, target) => void handleMoveNote(noteId, target)}
            />
        </aside>
    );
}
