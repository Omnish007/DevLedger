import { useMemo, useState, type DragEvent } from 'react';
import {
    Archive,
    ChevronDown,
    ChevronRight,
    FileText,
    Folder,
    FolderKanban,
    FolderOpen,
    FolderPlus,
    Lock,
    MoreHorizontal,
    MoveRight,
    Pin,
    Plus,
    Trash2,
} from 'lucide-react';
import type { NoteFolderRecord, NoteRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export interface ExplorerMoveTarget {
    projectId: string | null;
    folderId: string | null;
}

interface NotesExplorerTreeProps {
    notes: NoteRecord[];
    folders: NoteFolderRecord[];
    projectNames: Record<string, string>;
    selectedId: string | null;
    expandedKeys: Set<string>;
    searchQuery?: string | undefined;
    onToggleExpand: (key: string) => void;
    onSelectNote: (id: string) => void;
    onCreateNote: (target: ExplorerMoveTarget) => void;
    onCreateFolder: (target: { projectId: string | null; parentId: string | null }) => void;
    onRenameFolder: (folder: NoteFolderRecord) => void;
    onDeleteFolder: (folder: NoteFolderRecord) => void;
    onMoveNote: (noteId: string, target: ExplorerMoveTarget) => void;
    onMoveFolder: (folderId: string, target: { projectId: string | null; parentId: string | null }) => void;
    onRequestMoveDialog: (note: NoteRecord) => void;
    onTogglePin: (note: NoteRecord) => void;
}

interface DragPayload {
    kind: 'note' | 'folder';
    id: string;
}

function readDragPayload(event: DragEvent): DragPayload | null {
    try {
        const raw = event.dataTransfer.getData('application/x-devledger-tree');
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<DragPayload>;
        if ((parsed.kind === 'note' || parsed.kind === 'folder') && typeof parsed.id === 'string') {
            return { kind: parsed.kind, id: parsed.id };
        }
        return null;
    } catch {
        return null;
    }
}

function writeDragPayload(event: DragEvent, payload: DragPayload): void {
    event.dataTransfer.setData('application/x-devledger-tree', JSON.stringify(payload));
    event.dataTransfer.effectAllowed = 'move';
}

// Keep triggers in layout (opacity-0 instead of display:none) so Radix anchors never collapse to (0,0).
const ROW_ACTIONS_CLASS =
    'flex shrink-0 items-center gap-0.5 opacity-0 pointer-events-none transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-has-[[data-state=open]]:pointer-events-auto group-has-[[data-state=open]]:opacity-100';

/**
 * VS Code / Obsidian-style Notes Explorer tree showing project-less notes and folders directly
 * at the root level, followed by Pinned, Projects -> Folders -> Notes, Vault, and Archived.
 */
export function NotesExplorerTree({
    notes,
    folders,
    projectNames,
    selectedId,
    expandedKeys,
    searchQuery = '',
    onToggleExpand,
    onSelectNote,
    onCreateNote,
    onCreateFolder,
    onRenameFolder,
    onDeleteFolder,
    onMoveNote,
    onMoveFolder,
    onRequestMoveDialog,
    onTogglePin,
}: NotesExplorerTreeProps) {
    const [dropKey, setDropKey] = useState<string | null>(null);
    const isFiltering = searchQuery.trim().length > 0;

    const {
        pinnedNotes,
        lockedNotes,
        archivedNotes,
        projectCounts,
        projectIds,
        foldersByParent,
        notesByBucket,
        folderMatchCounts,
    } = useMemo(() => {
        const pinned: NoteRecord[] = [];
        const locked: NoteRecord[] = [];
        const archived: NoteRecord[] = [];
        const countsByProject = new Map<string, number>();
        const projSet = new Set<string>();
        const byParent = new Map<string, NoteFolderRecord[]>();
        const byBucket = new Map<string, NoteRecord[]>();
        const folderById = new Map<string, NoteFolderRecord>();

        for (const folder of folders) {
            folderById.set(folder.id, folder);
            if (!isFiltering && folder.projectId) projSet.add(folder.projectId);
            const key = `${folder.projectId ?? '__root__'}:${folder.parentId ?? '__root__'}`;
            const list = byParent.get(key) ?? [];
            list.push(folder);
            byParent.set(key, list);
        }
        if (!isFiltering) {
            for (const pid of Object.keys(projectNames)) projSet.add(pid);
        }
        const matchCounts = new Map<string, number>();
        for (const note of notes) {
            if (note.locked) {
                locked.push(note);
                continue;
            }
            if (note.archivedAt) {
                archived.push(note);
                continue;
            }
            if (note.projectId) {
                projSet.add(note.projectId);
                countsByProject.set(note.projectId, (countsByProject.get(note.projectId) ?? 0) + 1);
            }
            if (note.isPinned) {
                pinned.push(note);
                continue;
            }
            const key = `${note.projectId ?? '__root__'}:${note.folderId ?? '__root__'}`;
            const list = byBucket.get(key) ?? [];
            list.push(note);
            byBucket.set(key, list);
            // Accumulate recursive note counts up the folder chain for filtering/visibility.
            let cursor = note.folderId;
            const visited = new Set<string>();
            while (cursor && !visited.has(cursor)) {
                visited.add(cursor);
                matchCounts.set(cursor, (matchCounts.get(cursor) ?? 0) + 1);
                cursor = folderById.get(cursor)?.parentId ?? null;
            }
        }
        const sortedProjectIds = [...projSet].sort((a, b) =>
            (projectNames[a] ?? a).localeCompare(projectNames[b] ?? b),
        );
        return {
            pinnedNotes: pinned,
            lockedNotes: locked,
            archivedNotes: archived,
            projectCounts: countsByProject,
            projectIds: sortedProjectIds,
            foldersByParent: byParent,
            notesByBucket: byBucket,
            folderMatchCounts: matchCounts,
        };
    }, [notes, folders, projectNames, isFiltering]);

    const isExpanded = (key: string): boolean => isFiltering || expandedKeys.has(key);

    const handleDrop = (event: DragEvent, target: { projectId: string | null; folderId: string | null }) => {
        event.preventDefault();
        event.stopPropagation();
        setDropKey(null);
        const payload = readDragPayload(event);
        if (!payload) return;
        if (payload.kind === 'note') {
            onMoveNote(payload.id, target);
        } else if (payload.id !== target.folderId) {
            onMoveFolder(payload.id, { projectId: target.projectId, parentId: target.folderId });
        }
    };

    const renderNoteRow = (note: NoteRecord, depth: number, keyPrefix = 'note') => {
        const isSelected = selectedId === note.id;
        return (
            <div
                key={`${keyPrefix}:${note.id}`}
                role="treeitem"
                aria-selected={isSelected}
                draggable={!note.locked}
                onDragStart={(e) => writeDragPayload(e, { kind: 'note', id: note.id })}
                onClick={() => onSelectNote(note.id)}
                style={{ paddingLeft: `${depth * 14 + 8}px` }}
                className={cn(
                    'group flex h-7 cursor-pointer items-center justify-between gap-1.5 rounded-md pr-1 text-xs transition-colors',
                    isSelected
                        ? 'bg-primary/12 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground',
                )}
            >
                <span className="flex min-w-0 items-center gap-1.5">
                    {note.locked ? (
                        <Lock className="size-3 shrink-0 text-warning" />
                    ) : note.isPinned ? (
                        <Pin className="size-3 shrink-0 text-primary" />
                    ) : (
                        <FileText className="size-3 shrink-0 opacity-70" />
                    )}
                    <span className="truncate">{note.title || 'Untitled note'}</span>
                </span>
                {!note.locked && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                aria-label={`Actions for ${note.title || 'Untitled note'}`}
                                onClick={(e) => e.stopPropagation()}
                                className="flex size-5 shrink-0 items-center justify-center rounded opacity-0 pointer-events-none transition-opacity hover:bg-background/80 focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 data-[state=open]:pointer-events-auto data-[state=open]:opacity-100"
                            >
                                <MoreHorizontal className="size-3" />
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                            side="bottom"
                            align="end"
                            sideOffset={4}
                            collisionPadding={8}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <DropdownMenuItem onClick={() => onTogglePin(note)}>
                                <Pin className="mr-2 size-3.5" />
                                {note.isPinned ? 'Unpin note' : 'Pin note'}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => onRequestMoveDialog(note)}>
                                <MoveRight className="mr-2 size-3.5" />
                                Move to…
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        );
    };

    const renderFolderNode = (folder: NoteFolderRecord, depth: number) => {
        if (isFiltering && (folderMatchCounts.get(folder.id) ?? 0) === 0) return null;
        const key = `folder:${folder.id}`;
        const expanded = isExpanded(key);
        const childFolders = foldersByParent.get(`${folder.projectId ?? '__root__'}:${folder.id}`) ?? [];
        const childNotes = notesByBucket.get(`${folder.projectId ?? '__root__'}:${folder.id}`) ?? [];
        const isDropTarget = dropKey === key;
        return (
            <div key={key} role="group">
                <div
                    role="treeitem"
                    aria-expanded={expanded}
                    draggable
                    onDragStart={(e) => writeDragPayload(e, { kind: 'folder', id: folder.id })}
                    onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropKey(key);
                    }}
                    onDragLeave={() => setDropKey((cur) => (cur === key ? null : cur))}
                    onDrop={(e) => handleDrop(e, { projectId: folder.projectId, folderId: folder.id })}
                    onClick={() => onToggleExpand(key)}
                    style={{ paddingLeft: `${depth * 14 + 6}px` }}
                    className={cn(
                        'group flex h-7 cursor-pointer items-center justify-between gap-1 rounded-md pr-1 text-xs transition-colors hover:bg-surface-hover',
                        isDropTarget && 'bg-primary/15 ring-1 ring-primary/40',
                    )}
                >
                    <span className="flex min-w-0 items-center gap-1">
                        {expanded ? (
                            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        {expanded ? (
                            <FolderOpen className="size-3.5 shrink-0 text-primary/80" />
                        ) : (
                            <Folder className="size-3.5 shrink-0 text-primary/70" />
                        )}
                        <span className="truncate font-medium text-foreground">{folder.name}</span>
                        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                            {childNotes.length + childFolders.length}
                        </span>
                    </span>
                    <span className={ROW_ACTIONS_CLASS} onClick={(e) => e.stopPropagation()}>
                        <Button
                            size="icon"
                            variant="ghost"
                            className="size-5"
                            title="New note in folder"
                            aria-label={`New note in ${folder.name}`}
                            onClick={() => onCreateNote({ projectId: folder.projectId, folderId: folder.id })}
                        >
                            <Plus className="size-3" />
                        </Button>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-5"
                                    aria-label={`Folder options for ${folder.name}`}
                                >
                                    <MoreHorizontal className="size-3" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                                side="bottom"
                                align="end"
                                sideOffset={4}
                                collisionPadding={8}
                            >
                                <DropdownMenuItem
                                    onClick={() =>
                                        onCreateFolder({ projectId: folder.projectId, parentId: folder.id })
                                    }
                                >
                                    <FolderPlus className="mr-2 size-3.5" />
                                    New subfolder
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => onRenameFolder(folder)}>
                                    Rename folder
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                    className="text-danger-foreground"
                                    onClick={() => onDeleteFolder(folder)}
                                >
                                    <Trash2 className="mr-2 size-3.5" />
                                    Delete folder
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </span>
                </div>
                {expanded && (
                    <div className="ml-3 border-l border-border/45 pl-1">
                        {childFolders.map((sub) => renderFolderNode(sub, depth + 1))}
                        {childNotes.map((n) => renderNoteRow(n, depth + 1))}
                    </div>
                )}
            </div>
        );
    };

    const rootFolders = (foldersByParent.get('__root__:__root__') ?? []).filter(
        (f) => !isFiltering || (folderMatchCounts.get(f.id) ?? 0) > 0,
    );
    const rootNotes = notesByBucket.get('__root__:__root__') ?? [];
    const hasRootItems = rootFolders.length > 0 || rootNotes.length > 0;

    if (isFiltering && notes.length === 0) {
        return (
            <div className="min-h-0 flex-1 px-4 py-10 text-center text-xs text-muted-foreground">
                No matching notes
            </div>
        );
    }

    return (
        <div
            role="tree"
            aria-label="Notes explorer"
            onDragOver={(e) => {
                e.preventDefault();
                if (dropKey !== 'section:root') setDropKey('section:root');
            }}
            onDragLeave={(e) => {
                if (e.currentTarget === e.target) setDropKey(null);
            }}
            onDrop={(e) => handleDrop(e, { projectId: null, folderId: null })}
            className={cn(
                'min-h-0 flex-1 space-y-2 overflow-y-auto px-2 py-2 text-xs',
                dropKey === 'section:root' && 'bg-primary/[0.04]',
            )}
        >
            {pinnedNotes.length > 0 && (
                <div>
                    <button
                        type="button"
                        onClick={() => onToggleExpand('section:pinned')}
                        className="flex h-6 w-full items-center gap-1 px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                        {isExpanded('section:pinned') ? (
                            <ChevronDown className="size-3" />
                        ) : (
                            <ChevronRight className="size-3" />
                        )}
                        <Pin className="size-3 text-primary" />
                        <span>Pinned</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-75">
                            {pinnedNotes.length}
                        </span>
                    </button>
                    {isExpanded('section:pinned') &&
                        pinnedNotes.map((n) => renderNoteRow(n, 0, 'pinned'))}
                </div>
            )}

            {/* Root-level notes and folders (no project assigned) are always visible directly at root */}
            {(!isFiltering || hasRootItems) && (
            <div>
                <div className="group flex h-6 items-center justify-between px-1.5">
                    <span className="text-[11px] font-medium text-muted-foreground">
                        Notes{hasRootItems ? ` (${rootNotes.length + rootFolders.length})` : ''}
                    </span>
                    <span className={ROW_ACTIONS_CLASS}>
                        <Button
                            size="icon"
                            variant="ghost"
                            className="size-5"
                            title="New root note"
                            aria-label="New root note"
                            onClick={() => onCreateNote({ projectId: null, folderId: null })}
                        >
                            <Plus className="size-3" />
                        </Button>
                        <Button
                            size="icon"
                            variant="ghost"
                            className="size-5"
                            title="New root folder"
                            aria-label="New root folder"
                            onClick={() => onCreateFolder({ projectId: null, parentId: null })}
                        >
                            <FolderPlus className="size-3" />
                        </Button>
                    </span>
                </div>
                {hasRootItems ? (
                    <div>
                        {rootFolders.map((f) => renderFolderNode(f, 0))}
                        {rootNotes.map((n) => renderNoteRow(n, 0, 'root'))}
                    </div>
                ) : (
                    <p className="px-2 py-1 text-[11px] text-muted-foreground/65">
                        No unassigned notes
                    </p>
                )}
            </div>
            )}

            {projectIds.length > 0 && (
                <div>
                    <div className="flex h-6 items-center gap-1.5 px-1.5 text-[11px] font-medium text-muted-foreground">
                        <span>Projects</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-75">
                            {projectIds.length}
                        </span>
                    </div>
                    {projectIds.map((pid) => {
                        const key = `project:${pid}`;
                        const expanded = isExpanded(key);
                        const pFolders = foldersByParent.get(`${pid}:__root__`) ?? [];
                        const pNotes = notesByBucket.get(`${pid}:__root__`) ?? [];
                        const totalInProj = projectCounts.get(pid) ?? 0;
                        return (
                            <div key={key} role="group">
                                <div
                                    role="treeitem"
                                    aria-expanded={expanded}
                                    onDragOver={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setDropKey(key);
                                    }}
                                    onDragLeave={() => setDropKey((cur) => (cur === key ? null : cur))}
                                    onDrop={(e) => handleDrop(e, { projectId: pid, folderId: null })}
                                    onClick={() => onToggleExpand(key)}
                                    className={cn(
                                        'group flex h-7 cursor-pointer items-center justify-between gap-1 rounded-md px-1.5 transition-colors hover:bg-surface-hover',
                                        dropKey === key && 'bg-primary/15 ring-1 ring-primary/40',
                                    )}
                                >
                                    <span className="flex min-w-0 items-center gap-1.5">
                                        {expanded ? (
                                            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                                        ) : (
                                            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                                        )}
                                        <FolderKanban className="size-3.5 shrink-0 text-primary" />
                                        <span className="truncate font-medium text-foreground">
                                            {projectNames[pid] ?? 'Project'}
                                        </span>
                                        <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                                            {totalInProj}
                                        </span>
                                    </span>
                                    <span
                                        className={ROW_ACTIONS_CLASS}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="size-5"
                                            title="New note"
                                            aria-label={`New note in ${projectNames[pid] ?? 'project'}`}
                                            onClick={() => onCreateNote({ projectId: pid, folderId: null })}
                                        >
                                            <Plus className="size-3" />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            className="size-5"
                                            title="New folder"
                                            aria-label={`New folder in ${projectNames[pid] ?? 'project'}`}
                                            onClick={() =>
                                                onCreateFolder({ projectId: pid, parentId: null })
                                            }
                                        >
                                            <FolderPlus className="size-3" />
                                        </Button>
                                    </span>
                                </div>
                                {expanded && (
                                    <div className="ml-3 border-l border-border/45 pl-1">
                                        {pFolders.map((f) => renderFolderNode(f, 1))}
                                        {pNotes.map((n) => renderNoteRow(n, 1))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {lockedNotes.length > 0 && (
                <div>
                    <button
                        type="button"
                        onClick={() => onToggleExpand('section:vault')}
                        className="flex h-6 w-full items-center gap-1 px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                        {isExpanded('section:vault') ? (
                            <ChevronDown className="size-3" />
                        ) : (
                            <ChevronRight className="size-3" />
                        )}
                        <Lock className="size-3 text-warning" />
                        <span>Vault</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-75">
                            {lockedNotes.length}
                        </span>
                    </button>
                    {isExpanded('section:vault') &&
                        lockedNotes.map((n) => renderNoteRow(n, 0, 'vault'))}
                </div>
            )}

            {archivedNotes.length > 0 && (
                <div>
                    <button
                        type="button"
                        onClick={() => onToggleExpand('section:archived')}
                        className="flex h-6 w-full items-center gap-1 px-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                    >
                        {isExpanded('section:archived') ? (
                            <ChevronDown className="size-3" />
                        ) : (
                            <ChevronRight className="size-3" />
                        )}
                        <Archive className="size-3" />
                        <span>Archived</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-75">
                            {archivedNotes.length}
                        </span>
                    </button>
                    {isExpanded('section:archived') &&
                        archivedNotes.map((n) => renderNoteRow(n, 0, 'archived'))}
                </div>
            )}
        </div>
    );
}
