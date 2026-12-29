import { useCallback, useDeferredValue, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, FolderKanban, Plus, Upload } from 'lucide-react';
import type {
    ProjectDeleteMode,
    ProjectInput,
    ProjectRecord,
    ProjectStatus,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageControls } from '@/components/shared/PageControls';
import { SearchFilterInput } from '@/components/shared/SearchFilterInput';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { usePaginatedFetch } from '@/hooks/usePaginatedFetch';
import { friendlyError } from '@/lib/utils';
import { DeleteProjectDialog } from './DeleteProjectDialog';
import { ProjectCard } from './ProjectCard';
import { ProjectDetailSheet } from './ProjectDetailSheet';
import { ProjectFormDialog } from './ProjectFormDialog';
import { emptyProjectForm, projectFormSchema, type ProjectFormValues } from './project-form-schema';

interface Props {
    focusId?: string | undefined;
    onConsumeFocus?: () => void;
    onCreate: (input: ProjectInput) => Promise<void>;
    onUpdate: (id: string, input: Partial<ProjectInput> & { status?: ProjectStatus }) => Promise<void>;
    onArchive: (id: string) => Promise<void>;
    onRestore: (id: string) => Promise<void>;
    onRemove: (id: string, mode: ProjectDeleteMode) => Promise<void>;
    onExport: (id: string) => Promise<string | null>;
    onImport: () => Promise<void>;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
    loading: boolean;
}

const PAGE_SIZE = 30;

export function ProjectsPage({
    focusId,
    onConsumeFocus,
    onCreate,
    onUpdate,
    onArchive,
    onRestore,
    onRemove,
    onExport,
    onImport,
    onNavigateTarget,
    loading,
}: Props) {
    const [open, setOpen] = useState(false);
    const [editing, setEditing] = useState<ProjectRecord | null>(null);
    const [selectedProject, setSelectedProject] = useState<ProjectRecord | null>(null);
    const [pendingDelete, setPendingDelete] = useState<ProjectRecord | null>(null);
    const [query, setQuery] = useState('');
    const deferredQuery = useDeferredValue(query.trim().toLocaleLowerCase());
    const form = useForm<ProjectFormValues>({
        resolver: zodResolver(projectFormSchema),
        defaultValues: emptyProjectForm,
        mode: 'onChange',
    });
    const [saving, setSaving] = useState(false);
    const [showArchived, setShowArchived] = useState(false);
    const [offset, setOffset] = useState(0);
    const onConsumeFocusRef = useRef(onConsumeFocus);
    onConsumeFocusRef.current = onConsumeFocus;
    const focusRequestRef = useRef(0);

    const fetchProjects = useCallback(
        (requestedOffset: number) =>
            window.devLedger.projects.listPage({
                limit: PAGE_SIZE,
                offset: requestedOffset,
                query: deferredQuery,
                includeArchived: showArchived,
            }),
        [deferredQuery, showArchived],
    );

    const {
        items: pageRows,
        total,
        loading: pageLoading,
        error: pageError,
        setError: setPageError,
        loadPage,
    } = usePaginatedFetch({
        fetcher: fetchProjects,
        offset,
        errorFallback: 'Projects could not be loaded.',
        clearOnError: true,
    });

    useEffect(() => {
        if (!focusId || loading || pageLoading) return;
        const match = pageRows.find((item) => item.id === focusId);
        if (match) {
            setSelectedProject(match);
            onConsumeFocusRef.current?.();
            return;
        }
        const requestId = ++focusRequestRef.current;
        let active = true;
        void window.devLedger.projects
            .get(focusId)
            .then((project) => {
                if (!active || requestId !== focusRequestRef.current) return;
                if (project) setSelectedProject(project);
                onConsumeFocusRef.current?.();
            })
            .catch(() => {
                if (active && requestId === focusRequestRef.current) onConsumeFocusRef.current?.();
            });
        return () => {
            active = false;
        };
    }, [focusId, loading, pageLoading, pageRows]);

    async function runPageAction(
        action: () => Promise<unknown>,
        fallback: string,
        nextOffset = offset,
    ): Promise<boolean> {
        setPageError('');
        try {
            await action();
            if (nextOffset !== offset) setOffset(nextOffset);
            const page = await loadPage(nextOffset);
            if (page && page.items.length === 0 && page.total > 0 && nextOffset > 0) {
                const clamped = Math.max(0, Math.floor((page.total - 1) / PAGE_SIZE) * PAGE_SIZE);
                setOffset(clamped);
            }
            return true;
        } catch (cause) {
            setPageError(friendlyError(cause, fallback));
            return false;
        }
    }

    function resetForm() {
        setEditing(null);
        form.reset(emptyProjectForm);
    }

    function editProject(project: ProjectRecord) {
        setEditing(project);
        form.reset({ name: project.name, description: project.description, type: project.type });
        setOpen(true);
    }

    async function submit(values: ProjectFormValues) {
        setSaving(true);
        form.clearErrors('root');
        try {
            if (editing) await onUpdate(editing.id, values);
            else {
                await onCreate(values);
                setOffset(0);
            }
            resetForm();
            setOpen(false);
            await loadPage(editing ? offset : 0);
        } catch (caught) {
            form.setError('root', {
                type: 'server',
                message: friendlyError(caught, 'Project could not be saved.'),
            });
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className="workspace-page page-projects mx-auto space-y-5">
            <PageHeader
                title="Projects"
                description={total ? `${total} ${total === 1 ? 'project' : 'projects'}` : undefined}
                actions={
                    <>
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                                void runPageAction(onImport, 'Project archive could not be imported.')
                            }
                        >
                            <Upload className="size-3.5" />
                            Import archive
                        </Button>
                        <Button
                            size="sm"
                            onClick={() => {
                                resetForm();
                                setOpen(true);
                            }}
                        >
                            <Plus className="size-3.5" />
                            New project
                        </Button>
                    </>
                }
            />
            {pageError && (
                <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription>{pageError}</AlertDescription>
                </Alert>
            )}

            <div className="workspace-toolbar justify-between">
                <SearchFilterInput
                    aria-label="Filter projects by name or description"
                    clearLabel="Clear project filter"
                    value={query}
                    onValueChange={(next) => {
                        setOffset(0);
                        setQuery(next);
                    }}
                    placeholder="Filter projects…"
                    className="min-w-[220px] max-w-sm flex-1"
                />
                <div className="workspace-segmented" role="group" aria-label="Filter by archive status">
                    {([false, true] as const).map((archivedTab) => (
                        <button
                            key={String(archivedTab)}
                            type="button"
                            aria-pressed={showArchived === archivedTab}
                            data-active={showArchived === archivedTab}
                            onClick={() => {
                                setOffset(0);
                                setShowArchived(archivedTab);
                            }}
                            className="workspace-segmented-item"
                        >
                            {archivedTab ? 'Show archived' : 'Active'}
                        </button>
                    ))}
                </div>
            </div>

            {loading || pageLoading ? (
                <div
                    role="status"
                    aria-label="Loading projects"
                    className="grid gap-3 md:grid-cols-2 xl:grid-cols-3"
                >
                    {Array.from({ length: 6 }).map((_, index) => (
                        <div
                            key={index}
                            className="settings-group space-y-3 p-4"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <Skeleton className="h-3.5 w-20 rounded-sm" />
                                <Skeleton className="h-3 w-14 rounded-sm" />
                            </div>
                            <Skeleton className="h-4 w-3/4 rounded-sm" />
                            <Skeleton className="h-3 w-full rounded-sm" />
                            <Skeleton className="h-1 w-full rounded-full" />
                        </div>
                    ))}
                </div>
            ) : pageRows.length ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {pageRows.map((project) => (
                        <ProjectCard
                            key={project.id}
                            project={project}
                            onInspect={setSelectedProject}
                            onEdit={editProject}
                            onExport={(id) =>
                                void runPageAction(() => onExport(id), 'Project could not be exported.')
                            }
                            onArchive={(id) => {
                                const archivingSoleOnLaterPage =
                                    !showArchived &&
                                    offset > 0 &&
                                    pageRows.length <= 1 &&
                                    pageRows.some((item) => item.id === id);
                                const nextOffset = archivingSoleOnLaterPage
                                    ? Math.max(0, offset - PAGE_SIZE)
                                    : offset;
                                void runPageAction(
                                    () => onArchive(id),
                                    'Project could not be archived.',
                                    nextOffset,
                                );
                            }}
                            onRestore={(id) =>
                                void runPageAction(() => onRestore(id), 'Project could not be restored.')
                            }
                            onDelete={setPendingDelete}
                        />
                    ))}
                </div>
            ) : (
                !pageError && (
                    <Empty>
                        <EmptyHeader>
                            <EmptyMedia variant="icon">
                                <FolderKanban className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle>{query ? 'No matching projects' : 'No projects yet'}</EmptyTitle>
                            <EmptyDescription>
                                {query
                                    ? 'Try clearing or adjusting your project filter.'
                                    : 'Create a project to keep notes, tasks, documents and contacts together.'}
                            </EmptyDescription>
                        </EmptyHeader>
                        <EmptyContent>
                            {query ? (
                                <Button size="sm" variant="outline" onClick={() => setQuery('')}>
                                    Clear filter
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    onClick={() => {
                                        resetForm();
                                        setOpen(true);
                                    }}
                                >
                                    <Plus className="size-3.5" />
                                    Create project
                                </Button>
                            )}
                        </EmptyContent>
                    </Empty>
                )
            )}

            <PageControls
                offset={offset}
                limit={PAGE_SIZE}
                total={total}
                disabled={pageLoading}
                onPageChange={setOffset}
            />

            <ProjectDetailSheet
                project={selectedProject}
                onClose={() => setSelectedProject(null)}
                onStatusChange={async (id, status) => {
                    const archivingSoleOnLaterPage =
                        status === 'archived' &&
                        !showArchived &&
                        offset > 0 &&
                        pageRows.length <= 1 &&
                        pageRows.some((item) => item.id === id);
                    const nextOffset = archivingSoleOnLaterPage ? Math.max(0, offset - PAGE_SIZE) : offset;
                    const ok = await runPageAction(
                        () => onUpdate(id, { status }),
                        'Status update failed.',
                        nextOffset,
                    );
                    if (ok) setSelectedProject((c) => (c && c.id === id ? { ...c, status } : c));
                }}
                onNavigate={onNavigateTarget}
                onDelete={(project) => setPendingDelete(project)}
            />

            <DeleteProjectDialog
                project={pendingDelete}
                onClose={() => setPendingDelete(null)}
                onConfirm={async (id, mode) => {
                    const deletingSoleOnLaterPage =
                        offset > 0 && pageRows.length <= 1 && pageRows.some((item) => item.id === id);
                    const nextOffset = deletingSoleOnLaterPage ? Math.max(0, offset - PAGE_SIZE) : offset;
                    await onRemove(id, mode);
                    if (selectedProject?.id === id) setSelectedProject(null);
                    if (nextOffset !== offset) setOffset(nextOffset);
                    const page = await loadPage(nextOffset);
                    if (page && page.items.length === 0 && page.total > 0 && nextOffset > 0) {
                        setOffset(Math.max(0, Math.floor((page.total - 1) / PAGE_SIZE) * PAGE_SIZE));
                    }
                }}
            />

            <ProjectFormDialog
                open={open}
                editing={Boolean(editing)}
                saving={saving}
                form={form}
                onOpenChange={(next) => {
                    setOpen(next);
                    if (!next) resetForm();
                }}
                onSubmit={submit}
            />
        </div>
    );
}
