import { useCallback, useDeferredValue, useEffect, useState } from 'react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
const statusVariant: Record<DocumentRecord['status'], 'secondary' | 'success' | 'warning' | 'destructive'> = {
    queued: 'secondary',
    extracting: 'secondary',
    ocr_required: 'warning',
    indexed: 'success',
    failed: 'destructive',
    needs_attention: 'warning',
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
                <div
                    role={pageError || noticeIsError ? 'alert' : 'status'}
                    className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${pageError || noticeIsError ? 'border-danger/20 bg-danger-subtle text-danger-foreground' : 'border-border bg-surface-subtle text-foreground'}`}
                >
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                    <span>{pageError || notice}</span>
                </div>
            )}

            <div className="workspace-surface overflow-x-auto">
                {pageLoading || visible.length > 0 ? (
                    <div className="min-w-[820px]">
                        <div className="grid grid-cols-[minmax(220px,1fr)_140px_84px_120px_104px_116px] gap-3 border-b border-border bg-surface-subtle px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            <span>Document</span>
                            <span>Project</span>
                            <span>Size</span>
                            <span>Status</span>
                            <span>Added</span>
                            <span className="text-right">Action</span>
                        </div>
                        {pageLoading ? (
                            <p className="py-10 text-center text-xs text-muted-foreground">
                                Loading documents…
                            </p>
                        ) : (
                            visible.map((doc) => (
                                <div
                                    key={doc.id}
                                    className="document-row grid grid-cols-[minmax(220px,1fr)_140px_84px_120px_104px_116px] items-center gap-3 border-b border-border px-4 py-2.5 last:border-0"
                                >
                                    <div className="flex min-w-0 items-center gap-2.5">
                                        <Checkbox
                                            checked={selection.selectedSet.has(doc.id)}
                                            aria-label={`Select document ${doc.title}`}
                                            onCheckedChange={() =>
                                                selection.toggleOne(
                                                    doc.id,
                                                    false,
                                                    visible.map((item) => item.id),
                                                )
                                            }
                                        />
                                        <FileText className="size-4 shrink-0 text-muted-foreground" />
                                        <div className="min-w-0">
                                            <button
                                                type="button"
                                                onClick={() => void openDocument(doc.id)}
                                                disabled={doc.encrypted && !vaultUnlocked}
                                                className="max-w-full truncate text-left text-sm font-medium hover:underline disabled:opacity-60"
                                            >
                                                {doc.title}
                                            </button>
                                            <p className="truncate text-xs text-muted-foreground">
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
                                            className="min-h-6 truncate text-left text-xs text-muted-foreground hover:text-foreground hover:underline"
                                        >
                                            {projectNames[doc.projectId] ?? 'Project'}
                                        </button>
                                    ) : (
                                        <span className="text-xs text-muted-foreground">—</span>
                                    )}
                                    <span className="text-xs tabular-nums text-muted-foreground">
                                        {formatBytes(doc.sizeBytes)}
                                    </span>
                                    <Badge variant={doc.encrypted ? 'warning' : statusVariant[doc.status]}>
                                        {doc.encrypted ? 'Protected' : statusLabel[doc.status]}
                                    </Badge>
                                    <span className="text-xs text-muted-foreground">
                                        {formatDate(doc.createdAt)}
                                    </span>
                                    <div className="flex items-center justify-end gap-1">
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            className="h-8 px-2 text-xs"
                                            disabled={doc.encrypted && !vaultUnlocked}
                                            onClick={() => void openDocument(doc.id)}
                                        >
                                            Open <ArrowUpRight className="size-3.5" />
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="size-8 text-muted-foreground hover:text-danger"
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
                        <div className="py-14 text-center">
                            <FolderOpen className="mx-auto mb-2.5 size-5 text-muted-foreground" />
                            <p className="text-sm font-medium">No documents yet</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Import PDFs, Word docs, spreadsheets, CSV or Markdown files.
                            </p>
                            <Button
                                className="mt-4"
                                size="sm"
                                onClick={() => void importFile()}
                                disabled={busy || (protectWithVault && !vaultUnlocked)}
                            >
                                <Plus className="size-3.5" />
                                Import first document
                            </Button>
                        </div>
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
