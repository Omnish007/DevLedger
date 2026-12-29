import { useRef, useState, type ChangeEvent } from 'react';
import {
    BookOpen,
    Clock3,
    Download,
    FileUp,
    HelpCircle,
    History,
    Link2,
    ListPlus,
    LockKeyhole,
    LockOpen,
    MoreHorizontal,
    Pin,
    ShieldAlert,
    Trash2,
} from 'lucide-react';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';
import {
    Breadcrumb,
    BreadcrumbItem,
    BreadcrumbList,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type NoteSaveState = 'idle' | 'saving' | 'saved' | 'error';

interface NoteEditorHeaderProps {
    noteTitle: string;
    locked: boolean;
    vaultConfigured: boolean;
    showSecretAction?: boolean | undefined;
    hasSecretBlocks?: boolean | undefined;
    projectId: string;
    projectLabel?: string | undefined;
    saveState: NoteSaveState;
    connectionCount: number;
    isPinned?: boolean | undefined;
    onTogglePin?: (() => void) | undefined;
    onOpenVersions?: (() => void) | undefined;
    onProjectChange: (projectId: string) => void;
    onProjectChoice: (choice: { id: string; label: string } | null) => void;
    onOpenInspector: () => void;
    onConvertToTask?: (() => void) | undefined;
    onImportMarkdown: (event: ChangeEvent<HTMLInputElement>) => void;
    onExportMarkdown: () => void;
    onExportUnlockedMarkdown?: (() => void) | undefined;
    onInsertSecretBlock?: (() => void) | undefined;
    onLockSelected: () => void;
    onRemoveLock?: (() => void) | undefined;
    onDeleteSelected: () => void;
}

export function NoteEditorHeader({
    noteTitle,
    locked,
    vaultConfigured,
    showSecretAction = false,
    hasSecretBlocks = false,
    projectId,
    projectLabel,
    saveState,
    connectionCount,
    isPinned = false,
    onTogglePin,
    onOpenVersions,
    onProjectChange,
    onProjectChoice,
    onOpenInspector,
    onConvertToTask,
    onImportMarkdown,
    onExportMarkdown,
    onExportUnlockedMarkdown,
    onInsertSecretBlock,
    onLockSelected,
    onRemoveLock,
    onDeleteSelected,
}: NoteEditorHeaderProps) {
    const markdownInputRef = useRef<HTMLInputElement | null>(null);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);

    return (
        <div className="notes-editor-header flex h-11 shrink-0 items-center justify-between gap-2 px-4 sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Breadcrumb className="min-w-0">
                    <BreadcrumbList className="flex-nowrap gap-1 text-xs">
                        <BreadcrumbItem className="shrink-0">
                            <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
                            <BreadcrumbPage className="text-muted-foreground">Notes</BreadcrumbPage>
                        </BreadcrumbItem>
                        <BreadcrumbSeparator className="shrink-0 opacity-50" />
                        <BreadcrumbItem className="min-w-0">
                            <BreadcrumbPage className="max-w-[160px] truncate font-medium text-foreground sm:max-w-[260px]">
                                {noteTitle || 'Untitled note'}
                            </BreadcrumbPage>
                        </BreadcrumbItem>
                    </BreadcrumbList>
                </Breadcrumb>
                <span className="shrink-0 text-[11px] text-muted-foreground">
                    {saveState === 'saving' ? (
                        <span className="inline-flex items-center gap-1">
                            <Clock3 className="size-3" />
                            Saving…
                        </span>
                    ) : saveState === 'saved' ? (
                        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                            Saved
                        </span>
                    ) : saveState === 'error' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-danger">
                            <ShieldAlert className="size-3" />
                            Save failed
                        </span>
                    ) : null}
                </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
                <RemoteRecordPicker
                    entityType="project"
                    value={projectId}
                    onValueChange={onProjectChange}
                    onChoiceChange={onProjectChoice}
                    placeholder="No project"
                    selectedLabel={projectLabel}
                    className="h-7.5 w-36 text-xs sm:w-48"
                />
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7.5 gap-1.5 px-2.5 text-xs"
                    onClick={onOpenInspector}
                >
                    <Link2 className="size-3.5" />
                    <span className="hidden xl:inline">Connections</span>
                    {connectionCount > 0 && (
                        <span className="rounded bg-primary/12 px-1 py-0.25 font-mono text-[10.5px] font-semibold text-primary tabular-nums">
                            {connectionCount}
                        </span>
                    )}
                </Button>
                {locked && (
                    <Button size="sm" variant="outline" className="h-7.5 text-xs" onClick={onLockSelected}>
                        <LockKeyhole className="size-3.5" />
                        Lock
                    </Button>
                )}
                <input
                    ref={markdownInputRef}
                    type="file"
                    accept=".md,.markdown,text/markdown"
                    className="hidden"
                    onChange={onImportMarkdown}
                />
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7.5 text-muted-foreground hover:text-foreground"
                            title="Note actions"
                            aria-label="Note actions"
                        >
                            <MoreHorizontal className="size-4" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" sideOffset={6} className="w-52">
                        {!locked && onTogglePin && (
                            <DropdownMenuItem onClick={onTogglePin}>
                                <Pin className="mr-2 size-3.5" />
                                {isPinned ? 'Unpin note' : 'Pin note'}
                            </DropdownMenuItem>
                        )}
                        {!locked && onOpenVersions && (
                            <DropdownMenuItem onClick={onOpenVersions}>
                                <History className="mr-2 size-3.5" />
                                Version history
                            </DropdownMenuItem>
                        )}
                        {!locked && onConvertToTask && (
                            <DropdownMenuItem onClick={onConvertToTask}>
                                <ListPlus className="mr-2 size-3.5" />
                                To task
                            </DropdownMenuItem>
                        )}
                        {!locked && showSecretAction && onInsertSecretBlock && (
                            <DropdownMenuItem onClick={onInsertSecretBlock}>
                                <LockKeyhole className="mr-2 size-3.5" />
                                Insert secret block
                            </DropdownMenuItem>
                        )}
                        {!locked && <DropdownMenuSeparator />}
                        <DropdownMenuItem onClick={() => markdownInputRef.current?.click()}>
                            <FileUp className="mr-2 size-3.5" />
                            Import MD
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={onExportMarkdown}>
                            <Download className="mr-2 size-3.5" />
                            Export MD
                        </DropdownMenuItem>
                        {!locked && showSecretAction && hasSecretBlocks && onExportUnlockedMarkdown && (
                            <DropdownMenuItem onClick={onExportUnlockedMarkdown}>
                                <Download className="mr-2 size-3.5" />
                                Export unlocked
                            </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => setShortcutsOpen(true)}>
                            <HelpCircle className="mr-2 size-3.5" />
                            Inline @ shortcuts
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        {locked ? (
                            onRemoveLock && (
                                <DropdownMenuItem onClick={onRemoveLock}>
                                    <LockOpen className="mr-2 size-3.5" />
                                    Remove lock
                                </DropdownMenuItem>
                            )
                        ) : (
                            <>
                                {vaultConfigured && (
                                    <DropdownMenuItem onClick={onLockSelected}>
                                        <LockKeyhole className="mr-2 size-3.5" />
                                        Lock note
                                    </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                    className="text-danger focus:bg-danger/10 focus:text-danger"
                                    onClick={onDeleteSelected}
                                >
                                    <Trash2 className="mr-2 size-3.5" />
                                    Delete note
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>
            <Dialog open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
                <DialogContent className="max-w-sm">
                    <DialogHeader>
                        <DialogTitle className="text-sm">Inline @ shortcuts</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-2.5 text-xs text-muted-foreground">
                        <p>
                            Type <code className="rounded bg-surface-subtle px-1 py-0.5">@</code> anywhere for
                            project contacts, dates, or reminders:
                        </p>
                        <div className="space-y-1.5">
                            <div>
                                <code className="text-foreground">@t</code> Today ·{' '}
                                <code className="text-foreground">@tom</code> Tomorrow ·{' '}
                                <code className="text-foreground">@f</code> Friday
                            </div>
                            <div>
                                <code className="text-foreground">@May 15 3pm</code> ·{' '}
                                <code className="text-foreground">@in 3d</code> ·{' '}
                                <code className="text-foreground">@nw</code>
                            </div>
                            <div>
                                <code className="text-foreground">@r tomorrow 9am</code> sets a reminder
                            </div>
                        </div>
                        <div className="border-t border-border/60 pt-2">
                            Hover any table edge to add or resize rows and columns; use row/column handles or
                            press <code className="text-foreground">Tab</code> to move cells.
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
