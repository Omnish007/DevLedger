import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import {
    AlertCircle,
    Archive,
    ArrowUpRight,
    FileText,
    FolderOpen,
    Plus,
    RefreshCw,
    Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { DocumentRecord, WorkspaceNavigationTarget } from '@shared/contracts';
import { BulkActionBar } from '@/components/shared/BulkActionBar';
import { useConfirm } from '@/components/shared/confirm-context';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageControls } from '@/components/shared/PageControls';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useInitialProjectFilter } from '@/hooks/useInitialProjectFilter';
import { useMultiSelect } from '@/hooks/useMultiSelect';
import { usePaginatedFetch } from '@/hooks/usePaginatedFetch';
import { useProjectNames } from '@/hooks/useProjectNames';
import { formatBytes, formatDate, friendlyError } from '@/lib/utils';

interface Props {
    initialProjectId?: string | null | undefined;
    onConsumeFocus?: () => void;
    vaultUnlocked: boolean;
    onImport: (projectId?: string | null, protectWithVault?: boolean) => Promise<string | null>;
    onOpen: (id: string) => Promise<void>;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    refresh: () => Promise<void>;
}

const statusLabel: Record<DocumentRecord['status'], string> = {
    queued: 'Queued',
    extracting: 'Extracting',
    ocr_required: 'OCR required',
    indexed: 'Indexed',
    failed: 'Failed',
    needs_attention: 'Needs attention',
};
const statusDot: Record<DocumentRecord['status'], string> = {
    queued: 'bg-muted-foreground/45',
    extracting: 'bg-info',
    ocr_required: 'bg-warning',
    indexed: 'bg-success',
    failed: 'bg-danger',
    needs_attention: 'bg-warning',
};

const PAGE_SIZE = 40;

export function DocumentsPage({
    initialProjectId,
    onConsumeFocus,
    vaultUnlocked,
    onImport,
    onOpen,
    onNavigateTarget,
    refresh,
}: Props) {
    const confirm = useConfirm();
    const selection = useMultiSelect();
    const shiftKeyRef = useRef(false);
    const { projectId, setProjectId, offset, setOffset } = useInitialProjectFilter(
        initialProjectId,
        'all',
        onConsumeFocus,
    );
    const [query, setQuery] = useState('');
    const [showArchived, setShowArchived] = useState(false);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [noticeIsError, setNoticeIsError] = useState(false);
    const [protectWithVault, setProtectWithVault] = useState(false);
    const deferredQuery = useDeferredValue(query.trim());

    const fetchDocuments = useCallback(
        (requestedOffset: number) =>
            window.devLedger.documents.listPage({
                limit: PAGE_SIZE,
                offset: requestedOffset,
                query: deferredQuery,
                projectId: projectId === 'all' ? null : projectId,
                includeArchived: showArchived,
            }),
        [deferredQuery, projectId, showArchived],
    );

    const {
        items: visible,
        total,
        loading: pageLoading,
        error: pageError,
        loadPage,
    } = usePaginatedFetch({
        fetcher: fetchDocuments,
        offset,
        errorFallback: 'Documents could not be loaded.',
    });

    const { projectNames } = useProjectNames(visible.map((d) => d.projectId));

    useEffect(() => {
        if (!vaultUnlocked) setProtectWithVault(false);
    }, [vaultUnlocked]);

    async function openDocument(id: string) {
        setNotice('');
        setNoticeIsError(false);
        try {
            await onOpen(id);
        } catch (caught) {
            setNotice(friendlyError(caught, 'Document could not be opened.'));
            setNoticeIsError(true);
        }
    }

    async function removeDocument(doc: DocumentRecord) {
        if (
            !(await confirm({
                title: 'Move document to trash?',
                description: `Move "${doc.title}" to Trash? The underlying file will remain until permanently deleted.`,
                confirmLabel: 'Move to trash',
                destructive: true,
            }))
        ) {
            return;
        }
        try {
            await window.devLedger.documents.remove(doc.id);
            toast.success('Document moved to trash');
            await Promise.all([refresh(), loadPage()]);
        } catch (caught) {
            setNotice(friendlyError(caught, 'Document could not be moved to trash.'));
            setNoticeIsError(true);
        }
    }

    async function importFile() {
        setBusy(true);
        setNotice('');
        setNoticeIsError(false);
        try {
            const res = await onImport(projectId === 'all' ? null : projectId, protectWithVault);
            if (res) setNotice(res);
            setOffset(0);
            await refresh();
            await loadPage(0);
        } catch (e) {
            setNotice(friendlyError(e, 'Document import failed.'));
            setNoticeIsError(true);
        } finally {
            setBusy(false);
        }
    }

    return (
        <div className="workspace-page page-documents mx-auto space-y-5">
            <PageHeader
                title="Documents"
                description={total ? `${total} ${total === 1 ? 'document' : 'documents'}` : undefined}
                actions={
                    <>
                        <label
                            htmlFor="protect-document"
                            title={
                                vaultUnlocked
                                    ? 'Encrypt imported file with your vault key'
                                    : 'Unlock vault in Settings → Security to encrypt imported documents'
                            }
                            className="inline-flex min-h-8 items-center gap-2 px-1 text-xs text-muted-foreground"
                        >
                            <Checkbox
                                id="protect-document"
                                aria-label="Encrypt with vault"
                                checked={protectWithVault}
                                onCheckedChange={(c) => setProtectWithVault(c === true)}
                                disabled={!vaultUnlocked || busy}
                            />
                            <span>
                                Encrypt with vault
                                {!vaultUnlocked && (
                                    <span className="ml-1 text-muted-foreground/80">(Vault locked)</span>
                                )}
                            </span>
                        </label>
                        <Button
                            size="sm"
                            onClick={() => void importFile()}
                            disabled={busy || (protectWithVault && !vaultUnlocked)}
                        >
                            <Plus className="size-3.5" />
                            {busy ? 'Importing…' : 'Import document'}
                        </Button>
                    </>
                }
            />
            <div className="workspace-toolbar">
                <SearchFilterInput
                    className="min-w-[220px] max-w-md flex-1"
                    value={query}
                    onValueChange={(next) => {
                        setOffset(0);
                        setQuery(next);
                    }}
                    placeholder="Filter documents…"
                    aria-label="Filter documents by title or filename"
                    clearLabel="Clear document filter"
                />
                <RemoteRecordPicker
                    entityType="project"
                    value={projectId === 'all' ? '' : projectId}
                    onValueChange={(v) => {
                        setOffset(0);
                        setProjectId(v || 'all');
                    }}
                    placeholder="All projects"
                    selectedLabel={projectId === 'all' ? undefined : projectNames[projectId]}
                    className="w-48"
                />
                <Button
                    type="button"
                    size="sm"
                    variant={showArchived ? 'secondary' : 'outline'}
                    className="h-9 gap-1.5 text-xs"
                    onClick={() => {
                        setOffset(0);
                        setShowArchived((prev) => !prev);
                    }}
                >
                    <Archive className="size-3.5" />
                    {showArchived ? 'Showing archived' : 'Show archived'}
                </Button>
                <Button
                    variant="outline"
                    size="icon"
                    onClick={() => {
                        setNotice('');
                        setNoticeIsError(false);
                        void refresh()
                            .then(() => loadPage())
                            .catch((c: unknown) => {
                                setNotice(friendlyError(c, 'Documents could not be refreshed.'));
                                setNoticeIsError(true);
                            });
                    }}
                    aria-label="Refresh documents"
                    title="Refresh documents"
                >
                    <RefreshCw className="size-3.5" />
                </Button>
            </div>
            <BulkActionBar
                entityKind="document"
                selectedIds={selection.selectedIds}
                visibleIds={visible.map((doc) => doc.id)}
                showingArchived={showArchived}
                onSelectAll={() => selection.selectAll(visible.map((doc) => doc.id))}
                onClear={selection.clear}
                onExecuted={async (result) => {
                    selection.clear();
                    toast.success(result.summary);
                    await Promise.all([refresh(), loadPage()]);
                }}
                onError={(message) => {
                    setNotice(message);
                    setNoticeIsError(true);
                }}
            />
            {(pageError || notice) && (
                <Alert variant={pageError || noticeIsError ? 'destructive' : 'info'}>
                    <AlertCircle className="size-4" />
                    <AlertDescription>{pageError || notice}</AlertDescription>
                </Alert>
            )}

            <div className="settings-group overflow-x-auto">
                {pageLoading || visible.length > 0 ? (
                    <div className="min-w-[820px]">
                        <div className="grid grid-cols-[minmax(220px,1fr)_140px_84px_124px_104px_116px] gap-3 border-b border-border/70 bg-surface-subtle/35 px-4 py-2 text-[11px] font-medium text-muted-foreground">
                            <span>Document</span>
                            <span>Project</span>
                            <span>Size</span>
                            <span>Status</span>
                            <span>Added</span>
                            <span className="text-right">Action</span>
                        </div>
                        {pageLoading ? (
                            <div
                                role="status"
                                aria-label="Loading documents"
                                className="divide-y divide-border/65"
                            >
                                {Array.from({ length: 6 }).map((_, index) => (
                                    <div
                                        key={index}
                                        className="grid grid-cols-[minmax(220px,1fr)_140px_84px_124px_104px_116px] items-center gap-3 px-4 py-3"
                                    >
                                        <div className="flex items-center gap-2.5">
                                            <Skeleton className="size-4 rounded-sm" />
                                            <Skeleton className="size-4 rounded-sm" />
                                            <div className="flex-1 space-y-1">
                                                <Skeleton className="h-3.5 w-3/5 rounded-sm" />
                                                <Skeleton className="h-3 w-2/5 rounded-sm" />
                                            </div>
                                        </div>
                                        <Skeleton className="h-3 w-24 rounded-sm" />
                                        <Skeleton className="h-3 w-12 rounded-sm" />
                                        <Skeleton className="h-3 w-16 rounded-sm" />
                                        <Skeleton className="h-3 w-16 rounded-sm" />
                                        <Skeleton className="ml-auto h-7 w-20 rounded-md" />
                                    </div>
                                ))}
                            </div>
                        ) : (
                            visible.map((doc) => (
                                <div
                                    key={doc.id}
                                    className="document-row grid grid-cols-[minmax(220px,1fr)_140px_84px_124px_104px_116px] items-center gap-3 border-b border-border/65 px-4 py-2.5 transition-colors last:border-0 hover:bg-surface-hover/35"
                                >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                        <Checkbox
                                            checked={selection.selectedSet.has(doc.id)}
                                            aria-label={`Select document ${doc.title}`}
                                            onClick={(event) => {
                                                shiftKeyRef.current = event.shiftKey;
                                                event.stopPropagation();
                                            }}
                                            onCheckedChange={() => {
                                                const withShift = shiftKeyRef.current;
                                                shiftKeyRef.current = false;
                                                selection.toggleOne(
                                                    doc.id,
                                                    withShift,
                                                    visible.map((item) => item.id),
                                                );
                                            }}
                                        />
                                        <FileText className="size-3.5 shrink-0 text-muted-foreground/80" />
                                        <div className="min-w-0">
                                            <button
                                                type="button"
                                                onClick={() => void openDocument(doc.id)}
                                                disabled={doc.encrypted && !vaultUnlocked}
                                                className="max-w-full cursor-pointer truncate rounded-sm text-left text-[13.5px] font-medium text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                                            >
                                                {doc.title}
                                            </button>
                                            <p className="truncate text-[11px] text-muted-foreground">
                                                {doc.originalName} ·{' '}
                                                {doc.extension.replace('.', '').toUpperCase()}
                                            </p>
                                        </div>
                                    </div>
                                    {doc.projectId ? (
                                        <button
                                            type="button"
                                            onClick={() =>
                                                onNavigateTarget({
                                                    view: 'projects',
                                                    recordId: doc.projectId!,
                                                })
                                            }
                                            className="min-h-6 cursor-pointer truncate rounded-sm text-left text-xs text-muted-foreground hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                        >
                                            {projectNames[doc.projectId] ?? 'Project'}
                                        </button>
                                    ) : (
                                        <span className="text-xs text-muted-foreground/50">—</span>
                                    )}
                                    <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                                        {formatBytes(doc.sizeBytes)}
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                                        <span
                                            aria-hidden="true"
                                            className={`size-1.5 shrink-0 rounded-full ${doc.encrypted ? 'bg-warning' : statusDot[doc.status]}`}
                                        />
                                        {doc.encrypted ? 'Protected' : statusLabel[doc.status]}
                                    </span>
                                    <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                                        {formatDate(doc.createdAt)}
                                    </span>
                                    <div className="flex items-center justify-end gap-0.5">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                                            disabled={doc.encrypted && !vaultUnlocked}
                                            onClick={() => void openDocument(doc.id)}
                                        >
                                            Open <ArrowUpRight className="size-3" />
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="size-7 text-muted-foreground hover:text-danger-foreground"
                                            aria-label={`Move ${doc.title} to trash`}
                                            title="Move to trash"
                                            onClick={() => void removeDocument(doc)}
                                        >
                                            <Trash2 className="size-3.5" />
                                        </Button>
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                ) : (
                    !pageError && (
                        <Empty className="border-none py-14">
                            <EmptyHeader>
                                <EmptyMedia variant="icon">
                                    <FolderOpen className="size-5" />
                                </EmptyMedia>
                                <EmptyTitle>
                                    {query || projectId !== 'all' || showArchived
                                        ? 'No matching documents'
                                        : 'No documents yet'}
                                </EmptyTitle>
                                <EmptyDescription>
                                    {query || projectId !== 'all' || showArchived
                                        ? 'Adjust or clear your filters to see documents in your workspace.'
                                        : 'Import PDFs, Word docs, spreadsheets, CSV or Markdown files.'}
                                </EmptyDescription>
                            </EmptyHeader>
                            <EmptyContent>
                                {query || projectId !== 'all' || showArchived ? (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            setQuery('');
                                            setProjectId('all');
                                            setShowArchived(false);
                                            setOffset(0);
                                        }}
                                    >
                                        Clear filters
                                    </Button>
                                ) : (
                                    <Button
                                        size="sm"
                                        onClick={() => void importFile()}
                                        disabled={busy || (protectWithVault && !vaultUnlocked)}
                                    >
                                        <Plus className="size-3.5" />
                                        Import first document
                                    </Button>
                                )}
                            </EmptyContent>
                        </Empty>
                    )
                )}
            </div>

            <PageControls
                offset={offset}
                limit={PAGE_SIZE}
                total={total}
                disabled={pageLoading}
                onPageChange={setOffset}
            />
        </div>
    );
}
