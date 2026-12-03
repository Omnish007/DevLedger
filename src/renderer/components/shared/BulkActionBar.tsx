import { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, CheckSquare, FolderInput, Tag, Trash2, X } from 'lucide-react';
import type {
    BulkActionResult,
    BulkDocumentAction,
    BulkNoteAction,
    BulkTaskAction,
    ProjectRecord,
    TagRecord,
    TaskStatus,
} from '@shared/contracts';
import { useConfirm } from '@/components/shared/confirm-context';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { friendlyError } from '@/lib/utils';

type BulkEntityKind = 'task' | 'note' | 'document';

interface BulkActionBarProps {
    entityKind: BulkEntityKind;
    selectedIds: string[];
    visibleIds: string[];
    showingArchived: boolean;
    compact?: boolean;
    onSelectAll: () => void;
    onClear: () => void;
    onExecuted: (result: BulkActionResult) => Promise<void> | void;
    onError: (message: string) => void;
}

const TASK_STATUS_OPTIONS: Array<{ value: TaskStatus; label: string }> = [
    { value: 'not_started', label: 'Not started' },
    { value: 'in_progress', label: 'In progress' },
    { value: 'waiting', label: 'Waiting' },
    { value: 'blocked', label: 'Blocked' },
    { value: 'completed', label: 'Completed' },
    { value: 'cancelled', label: 'Cancelled' },
];

/**
 * Shared bulk operations toolbar for Tasks, Notes, and Documents multi-selection.
 */
export function BulkActionBar({
    entityKind,
    selectedIds,
    visibleIds,
    showingArchived,
    compact = false,
    onSelectAll,
    onClear,
    onExecuted,
    onError,
}: BulkActionBarProps) {
    const confirm = useConfirm();
    const [projects, setProjects] = useState<ProjectRecord[]>([]);
    const [tags, setTags] = useState<TagRecord[]>([]);
    const [statusValue, setStatusValue] = useState<TaskStatus>('completed');
    const [targetProjectId, setTargetProjectId] = useState('__choose__');
    const [targetTagId, setTargetTagId] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (selectedIds.length === 0) return;
        let active = true;
        void Promise.all([
            window.devLedger.projects.listPage({ limit: 100, offset: 0 }),
            window.devLedger.operations.listTagsPage({ limit: 100, offset: 0 }),
        ])
            .then(([projPage, tagPage]) => {
                if (!active) return;
                setProjects(projPage.items);
                setTags(tagPage.items);
                if (!targetTagId && tagPage.items.length > 0) {
                    setTargetTagId(tagPage.items[0]!.id);
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [selectedIds.length, targetTagId]);

    if (selectedIds.length === 0) return null;

    async function dispatch(
        action: BulkTaskAction | BulkNoteAction | BulkDocumentAction,
        confirmation?: { title: string; description: string; confirmLabel: string; destructive?: boolean },
    ) {
        if (busy) return;
        if (confirmation && !(await confirm(confirmation))) return;
        setBusy(true);
        onError('');
        try {
            let result: BulkActionResult;
            if (entityKind === 'task') {
                result = await window.devLedger.bulk.tasks(selectedIds, action as BulkTaskAction);
            } else if (entityKind === 'note') {
                result = await window.devLedger.bulk.notes(selectedIds, action as BulkNoteAction);
            } else {
                result = await window.devLedger.bulk.documents(selectedIds, action as BulkDocumentAction);
            }
            await onExecuted(result);
        } catch (caught) {
            onError(friendlyError(caught, 'Bulk operation failed.'));
        } finally {
            setBusy(false);
        }
    }

    const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

    return (
        <div
            role="region"
            aria-label="Bulk actions"
            className={`flex flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-2 text-xs ${compact ? 'text-[11px]' : ''}`}
        >
            <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <CheckSquare className="size-3.5 text-primary" />
                <span>{selectedIds.length} selected</span>
                {!allVisibleSelected && visibleIds.length > 0 && (
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-[11px]"
                        onClick={onSelectAll}
                    >
                        Select visible ({visibleIds.length})
                    </Button>
                )}
            </div>

            <div className="flex flex-1 flex-wrap items-center gap-1.5">
                {entityKind === 'task' && (
                    <div className="inline-flex items-center gap-1">
                        <NativeSelect
                            aria-label="Bulk task status"
                            value={statusValue}
                            onChange={(e) => setStatusValue(e.target.value as TaskStatus)}
                            className="h-7.5 w-32 text-xs"
                        >
                            {TASK_STATUS_OPTIONS.map((opt) => (
                                <NativeSelectOption key={opt.value} value={opt.value}>
                                    {opt.label}
                                </NativeSelectOption>
                            ))}
                        </NativeSelect>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7.5 px-2 text-xs"
                            disabled={busy}
                            onClick={() => void dispatch({ type: 'status', status: statusValue })}
                        >
                            Set status
                        </Button>
                    </div>
                )}

                <div className="inline-flex items-center gap-1">
                    <NativeSelect
                        aria-label="Bulk target project"
                        value={targetProjectId}
                        onChange={(e) => setTargetProjectId(e.target.value)}
                        className="h-7.5 w-36 text-xs"
                    >
                        <NativeSelectOption value="__choose__">Move to project…</NativeSelectOption>
                        {entityKind !== 'task' && (
                            <NativeSelectOption value="">No project (general)</NativeSelectOption>
                        )}
                        {projects.map((proj) => (
                            <NativeSelectOption key={proj.id} value={proj.id}>
                                {proj.name}
                            </NativeSelectOption>
                        ))}
                    </NativeSelect>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7.5 gap-1 px-2 text-xs"
                        disabled={
                            busy ||
                            targetProjectId === '__choose__' ||
                            (entityKind === 'task' && !targetProjectId)
                        }
                        onClick={() => {
                            if (targetProjectId === '__choose__') return;
                            if (entityKind === 'task') {
                                if (!targetProjectId) return;
                                void dispatch({ type: 'move_project', projectId: targetProjectId });
                            } else {
                                void dispatch({
                                    type: 'move_project',
                                    projectId: targetProjectId || null,
                                });
                            }
                        }}
                    >
                        <FolderInput className="size-3" />
                        Move
                    </Button>
                </div>

                {tags.length > 0 && (
                    <div className="inline-flex items-center gap-1">
                        <NativeSelect
                            aria-label="Bulk tag"
                            value={targetTagId}
                            onChange={(e) => setTargetTagId(e.target.value)}
                            className="h-7.5 w-32 text-xs"
                        >
                            {tags.map((tag) => (
                                <NativeSelectOption key={tag.id} value={tag.id}>
                                    {tag.name}
                                </NativeSelectOption>
                            ))}
                        </NativeSelect>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7.5 gap-1 px-2 text-xs"
                            disabled={busy || !targetTagId}
                            onClick={() => void dispatch({ type: 'add_tag', tagId: targetTagId })}
                        >
                            <Tag className="size-3" />
                            +Tag
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7.5 px-2 text-xs"
                            disabled={busy || !targetTagId}
                            onClick={() => void dispatch({ type: 'remove_tag', tagId: targetTagId })}
                        >
                            −Tag
                        </Button>
                    </div>
                )}

                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7.5 gap-1 px-2 text-xs"
                    disabled={busy}
                    onClick={() => void dispatch({ type: 'archive', archived: !showingArchived })}
                >
                    {showingArchived ? (
                        <>
                            <ArchiveRestore className="size-3" />
                            Unarchive
                        </>
                    ) : (
                        <>
                            <Archive className="size-3" />
                            Archive
                        </>
                    )}
                </Button>

                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7.5 gap-1 border-danger/35 px-2 text-xs text-danger hover:bg-danger/10"
                    disabled={busy}
                    onClick={() =>
                        void dispatch(
                            { type: 'delete' },
                            {
                                title: `Move ${selectedIds.length} ${entityKind}${selectedIds.length === 1 ? '' : 's'} to Trash?`,
                                description:
                                    entityKind === 'note'
                                        ? 'Selected notes will move to Trash (locked notes remain protected).'
                                        : `Selected ${entityKind}s can be restored later from Trash.`,
                                confirmLabel: 'Move to Trash',
                                destructive: true,
                            },
                        )
                    }
                >
                    <Trash2 className="size-3" />
                    Delete
                </Button>
            </div>

            <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-7 shrink-0"
                onClick={onClear}
                aria-label="Clear selection"
            >
                <X className="size-3.5" />
            </Button>
        </div>
    );
}
