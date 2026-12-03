import { useCallback, useDeferredValue, useEffect, useState } from 'react';
import {
    AlertTriangle,
    FileText,
    FolderKanban,
    ListTodo,
    NotebookPen,
    RotateCcw,
    Trash2,
    Users,
} from 'lucide-react';
import { toast } from 'sonner';
import type { EntityType, ProjectRecord, TrashItemRecord } from '@shared/contracts';
import { PageControls } from '@/components/shared/PageControls';
import { PageHeader } from '@/components/shared/PageHeader';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { useConfirm } from '@/components/shared/confirm-context';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { usePaginatedFetch } from '@/hooks/usePaginatedFetch';
import { formatDate, formatRelative, friendlyError } from '@/lib/utils';

type TrashFilterType = 'all' | EntityType;

const FILTER_TABS: Array<{ id: TrashFilterType; label: string }> = [
    { id: 'all', label: 'All items' },
    { id: 'project', label: 'Projects' },
    { id: 'task', label: 'Tasks' },
    { id: 'note', label: 'Notes' },
    { id: 'document', label: 'Documents' },
    { id: 'contact', label: 'Contacts' },
];

const ICON_BY_TYPE: Record<EntityType, typeof FolderKanban> = {
    project: FolderKanban,
    note: NotebookPen,
    task: ListTodo,
    document: FileText,
    contact: Users,
};

const PAGE_SIZE = 40;

interface TrashPageProps {
    refreshWorkspace: () => Promise<void>;
}

/**
 * Unified Trash / Recycle Bin manager for restoring or permanently purging deleted entities.
 */
export function TrashPage({ refreshWorkspace }: TrashPageProps) {
    const confirm = useConfirm();
    const [typeFilter, setTypeFilter] = useState<TrashFilterType>('all');
    const [query, setQuery] = useState('');
    const deferredQuery = useDeferredValue(query.trim());
    const [offset, setOffset] = useState(0);
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [actionError, setActionError] = useState('');

    // Parent-conflict restoration prompt state
    const [restoreConflictItem, setRestoreConflictItem] = useState<TrashItemRecord | null>(null);
    const [activeProjects, setActiveProjects] = useState<ProjectRecord[]>([]);
    const [targetProjectId, setTargetProjectId] = useState('');

    const fetchTrash = useCallback(
        (requestedOffset: number) =>
            window.devLedger.trash.listPage({
                limit: PAGE_SIZE,
                offset: requestedOffset,
                query: deferredQuery || undefined,
                entityType: typeFilter === 'all' ? undefined : typeFilter,
            }),
        [deferredQuery, typeFilter],
    );

    const {
        items,
        total,
        loading,
        error: pageError,
        loadPage,
    } = usePaginatedFetch({
        fetcher: fetchTrash,
        offset,
        errorFallback: 'Trash items could not be loaded.',
    });

    useEffect(() => {
        if (!restoreConflictItem) return;
        let active = true;
        void window.devLedger.projects
            .listPage({ limit: 100, offset: 0 })
            .then((page) => {
                if (!active) return;
                setActiveProjects(page.items);
                if (page.items.length > 0) {
                    setTargetProjectId((prev) => prev || page.items[0]!.id);
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [restoreConflictItem]);

    async function handleRestore(item: TrashItemRecord, overrideProjectId?: string | null) {
        if (item.parentDeleted && overrideProjectId === undefined) {
            setTargetProjectId('');
            setRestoreConflictItem(item);
            return;
        }
        const key = `restore:${item.entityType}:${item.entityId}`;
        setBusyKey(key);
        setActionError('');
        try {
            await window.devLedger.trash.restore(item.entityType, item.entityId, overrideProjectId);
            setRestoreConflictItem(null);
            toast.success(`Restored "${item.title}".`);
            await refreshWorkspace();
            await loadPage();
        } catch (caught) {
            setActionError(friendlyError(caught, 'Item could not be restored.'));
        } finally {
            setBusyKey(null);
        }
    }

    async function handlePurge(item: TrashItemRecord) {
        if (
            !(await confirm({
                title: `Permanently delete ${item.entityType}?`,
                description: `“${item.title}” and its associated history or files will be permanently erased and cannot be recovered.`,
                confirmLabel: 'Delete permanently',
                destructive: true,
            }))
        ) {
            return;
        }
        const key = `purge:${item.entityType}:${item.entityId}`;
        setBusyKey(key);
        setActionError('');
        try {
            await window.devLedger.trash.purge(item.entityType, item.entityId);
            toast.success(`Permanently deleted "${item.title}".`);
            await refreshWorkspace();
            await loadPage();
        } catch (caught) {
            setActionError(friendlyError(caught, 'Item could not be permanently deleted.'));
        } finally {
            setBusyKey(null);
        }
    }

    async function handleEmptyTrash() {
        if (
            !(await confirm({
                title: 'Empty Trash permanently?',
                description: `All ${total} recoverable record(s) in Trash will be permanently erased. This cannot be undone.`,
                confirmLabel: 'Empty Trash',
                destructive: true,
            }))
        ) {
            return;
        }
        setBusyKey('empty');
        setActionError('');
        try {
            const result = await window.devLedger.trash.empty();
            toast.success(`Permanently purged ${result.purgedCount} item(s).`);
            setOffset(0);
            await refreshWorkspace();
            await loadPage(0);
        } catch (caught) {
            setActionError(friendlyError(caught, 'Trash could not be emptied.'));
        } finally {
            setBusyKey(null);
        }
    }

    const displayError = actionError || pageError;

    return (
        <div className="workspace-page page-trash mx-auto space-y-5">
            <PageHeader
                title="Trash"
                description="Restore deleted records or permanently erase them from local storage."
                actions={
                    <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={total === 0 || busyKey !== null}
                        onClick={() => void handleEmptyTrash()}
                    >
                        <Trash2 className="size-3.5" />
                        Empty Trash
                    </Button>
                }
            />

            {displayError && (
                <Alert variant="destructive" className="py-2">
                    <AlertDescription>{displayError}</AlertDescription>
                </Alert>
            )}

            <div className="workspace-toolbar justify-between">
                <div className="workspace-segmented flex-wrap" role="group" aria-label="Filter trash by type">
                    {FILTER_TABS.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            aria-pressed={typeFilter === tab.id}
                            data-active={typeFilter === tab.id}
                            onClick={() => {
                                setOffset(0);
                                setTypeFilter(tab.id);
                            }}
                            className="workspace-segmented-item"
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
                <SearchFilterInput
                    value={query}
                    onValueChange={(next) => {
                        setOffset(0);
                        setQuery(next);
                    }}
                    placeholder="Filter deleted records…"
                    aria-label="Filter trash records"
                    clearLabel="Clear trash filter"
                    className="min-w-[200px] max-w-xs flex-1"
                />
            </div>

            <div className="workspace-surface overflow-hidden rounded-[var(--workspace-radius)]">
                {loading ? (
                    <div role="status" aria-label="Loading Trash" className="divide-y divide-border/60">
                        {Array.from({ length: 5 }).map((_, index) => (
                            <div key={index} className="flex items-center justify-between gap-3 px-4 py-3.5">
                                <div className="flex flex-1 items-center gap-3">
                                    <Skeleton className="size-8 rounded-lg" />
                                    <div className="flex-1 space-y-1.5">
                                        <Skeleton className="h-4 w-2/5" />
                                        <Skeleton className="h-3 w-3/5" />
                                    </div>
                                </div>
                                <Skeleton className="h-8 w-24" />
                            </div>
                        ))}
                    </div>
                ) : items.length === 0 ? (
                    <Empty className="border-none py-14">
                        <EmptyHeader>
                            <EmptyMedia variant="icon">
                                <Trash2 className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle>
                                {query || typeFilter !== 'all'
                                    ? 'No matching items in Trash'
                                    : 'Trash is empty'}
                            </EmptyTitle>
                            <EmptyDescription>
                                Deleted projects, tasks, notes, documents, and contacts appear here before
                                permanent purge.
                            </EmptyDescription>
                        </EmptyHeader>
                    </Empty>
                ) : (
                    <div className="divide-y divide-border">
                        {items.map((item) => {
                            const Icon = ICON_BY_TYPE[item.entityType];
                            const itemBusy =
                                busyKey === 'empty' ||
                                busyKey === `restore:${item.entityType}:${item.entityId}` ||
                                busyKey === `purge:${item.entityType}:${item.entityId}`;
                            return (
                                <div
                                    key={`${item.entityType}:${item.entityId}`}
                                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                                >
                                    <div className="flex min-w-0 flex-1 items-start gap-3">
                                        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-surface-subtle text-muted-foreground">
                                            <Icon className="size-4" />
                                        </span>
                                        <div className="min-w-0 space-y-1">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="truncate text-sm font-medium text-foreground">
                                                    {item.title}
                                                </span>
                                                <Badge variant="outline" className="capitalize">
                                                    {item.entityType}
                                                </Badge>
                                                {item.parentDeleted && (
                                                    <Badge variant="warning" className="gap-1">
                                                        <AlertTriangle className="size-3" />
                                                        Parent project deleted
                                                    </Badge>
                                                )}
                                            </div>
                                            <p className="truncate text-muted-foreground">
                                                {item.subtitle}
                                                {item.projectName ? ` · Project: ${item.projectName}` : ''} ·
                                                Deleted {formatRelative(item.deletedAt)}
                                                {item.restoreUntil
                                                    ? ` · Retention target ${formatDate(item.restoreUntil)}`
                                                    : ''}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            disabled={itemBusy}
                                            onClick={() => void handleRestore(item)}
                                            className="h-8 gap-1.5 text-xs"
                                        >
                                            <RotateCcw className="size-3.5" />
                                            Restore
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            disabled={itemBusy || Boolean(item.locked)}
                                            onClick={() => void handlePurge(item)}
                                            className="h-8 gap-1 text-xs text-muted-foreground hover:bg-danger/10 hover:text-danger"
                                        >
                                            <Trash2 className="size-3.5" />
                                            Delete permanently
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            <PageControls
                offset={offset}
                limit={PAGE_SIZE}
                total={total}
                disabled={loading}
                onPageChange={setOffset}
            />

            <Dialog
                open={Boolean(restoreConflictItem)}
                onOpenChange={(open) => !open && busyKey === null && setRestoreConflictItem(null)}
            >
                <DialogContent className="w-[min(94vw,480px)]">
                    <DialogHeader>
                        <DialogTitle>
                            Choose destination for restored {restoreConflictItem?.entityType}
                        </DialogTitle>
                        <DialogDescription>
                            Its original project (“{restoreConflictItem?.projectName ?? 'Unknown'}”) is in
                            Trash or no longer exists.
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 text-xs">
                        <div className="space-y-1.5">
                            <Label htmlFor="restore-target-project">Active project</Label>
                            <NativeSelect
                                id="restore-target-project"
                                value={targetProjectId}
                                onChange={(e) => setTargetProjectId(e.target.value)}
                                className="h-9 w-full text-xs"
                            >
                                {restoreConflictItem?.entityType !== 'task' && (
                                    <NativeSelectOption value="">Restore without project</NativeSelectOption>
                                )}
                                {activeProjects.map((proj) => (
                                    <NativeSelectOption key={proj.id} value={proj.id}>
                                        {proj.name}
                                    </NativeSelectOption>
                                ))}
                            </NativeSelect>
                        </div>
                        <DialogFooter>
                            <Button
                                type="button"
                                variant="outline"
                                disabled={busyKey !== null}
                                onClick={() => setRestoreConflictItem(null)}
                            >
                                Cancel
                            </Button>
                            <Button
                                type="button"
                                disabled={
                                    busyKey !== null ||
                                    !restoreConflictItem ||
                                    (restoreConflictItem.entityType === 'task' && !targetProjectId)
                                }
                                onClick={() => {
                                    if (!restoreConflictItem) return;
                                    void handleRestore(restoreConflictItem, targetProjectId || null);
                                }}
                            >
                                Restore into destination
                            </Button>
                        </DialogFooter>
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
