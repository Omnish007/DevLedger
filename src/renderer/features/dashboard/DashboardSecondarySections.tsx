import { ArrowUpRight, FolderKanban, LockKeyhole, NotebookPen, SquareCheckBig } from 'lucide-react';
import type {
    DashboardChecklistItem,
    NoteRecord,
    ProjectRecord,
    WorkspaceNavigationTarget,
} from '@shared/contracts';
import { DashboardRowsSkeleton } from '@/components/shared/PageSkeletons';
import { Button } from '@/components/ui/button';
import { formatRelative } from '@/lib/utils';
import { stripHtmlToPlainText as cleanHtml } from '@domain/html-text';

export function DashboardNoteChecklistsSection({
    noteActionItems,
    onOpenNotes,
    onNavigateTarget,
}: {
    noteActionItems: DashboardChecklistItem[];
    onOpenNotes: () => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}) {
    if (noteActionItems.length === 0) return null;
    return (
        <section>
            <div className="flex items-center justify-between pr-0.5">
                <div className="flex items-center gap-2">
                    <h2 className="settings-group-label mb-0 pb-1.5">Pending in notes</h2>
                    <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {noteActionItems.length}
                    </span>
                </div>
                <button
                    type="button"
                    onClick={onOpenNotes}
                    className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    All notes <ArrowUpRight className="size-3" />
                </button>
            </div>
            <div className="settings-group divide-y divide-border/65">
                {noteActionItems.map((item, idx) => (
                    <button
                        key={`${item.noteId}-${idx}`}
                        type="button"
                        onClick={() =>
                            onNavigateTarget({
                                view: 'notes',
                                recordId: item.noteId,
                                projectId: item.projectId,
                            })
                        }
                        className="group flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover/45"
                    >
                        <SquareCheckBig
                            className="size-3.5 shrink-0 text-muted-foreground/75"
                            aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px] text-foreground group-hover:text-primary">
                            {item.text}
                        </span>
                        <span className="max-w-[160px] shrink-0 truncate text-[11px] text-muted-foreground">
                            {item.noteTitle}
                        </span>
                    </button>
                ))}
            </div>
        </section>
    );
}

export function DashboardActiveProjectsSection({
    loading,
    activeProjects,
    onOpenProjects,
    onNavigateTarget,
}: {
    loading: boolean;
    activeProjects: ProjectRecord[];
    onOpenProjects: () => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}) {
    return (
        <section>
            <div className="flex items-center justify-between pr-0.5">
                <div className="flex items-center gap-2">
                    <h2 className="settings-group-label mb-0 pb-1.5">Active projects</h2>
                    {activeProjects.length > 0 && (
                        <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                            {activeProjects.length}
                        </span>
                    )}
                </div>
                <button
                    type="button"
                    onClick={onOpenProjects}
                    className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    All projects <ArrowUpRight className="size-3" />
                </button>
            </div>
            <div className="settings-group">
                {loading ? (
                    <DashboardRowsSkeleton count={3} />
                ) : activeProjects.length ? (
                    <div className="divide-y divide-border/65">
                        {activeProjects.slice(0, 6).map((project) => {
                            const done = Math.max(0, project.taskCount - project.openTaskCount);
                            const pct =
                                project.taskCount > 0 ? Math.round((done / project.taskCount) * 100) : 0;
                            return (
                                <button
                                    key={project.id}
                                    type="button"
                                    onClick={() =>
                                        onNavigateTarget({ view: 'projects', recordId: project.id })
                                    }
                                    className="group flex w-full flex-col gap-1.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover/45"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <FolderKanban
                                            className="size-3.5 shrink-0 text-muted-foreground/75"
                                            aria-hidden="true"
                                        />
                                        <div className="min-w-0 flex-1">
                                            <div className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
                                                {project.name}
                                            </div>
                                            <div className="text-[11px] tabular-nums text-muted-foreground">
                                                {project.openTaskCount} open · {project.noteCount} notes
                                            </div>
                                        </div>
                                        <ArrowUpRight className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-80" />
                                    </div>
                                    {project.taskCount > 0 && (
                                        <div className="flex items-center gap-2 pl-6">
                                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-subtle">
                                                <div
                                                    className="h-full rounded-full bg-primary/80 transition-all"
                                                    style={{ width: `${pct}%` }}
                                                />
                                            </div>
                                            <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                                                {done}/{project.taskCount}
                                            </span>
                                        </div>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                ) : (
                    <div className="flex flex-col items-center justify-center px-6 py-8 text-center text-xs text-muted-foreground">
                        <FolderKanban className="mb-1.5 size-4 opacity-60" />
                        <p className="font-medium text-foreground">No active projects yet.</p>
                        <Button
                            className="mt-3 h-7 text-xs"
                            size="sm"
                            variant="outline"
                            onClick={onOpenProjects}
                        >
                            Create project
                        </Button>
                    </div>
                )}
            </div>
        </section>
    );
}

export function DashboardRecentNotesSection({
    recentNotes,
    onOpenNotes,
    onNavigateTarget,
}: {
    recentNotes: NoteRecord[];
    onOpenNotes: () => void;
    onNavigateTarget: (target: WorkspaceNavigationTarget) => void;
}) {
    if (recentNotes.length === 0) return null;
    return (
        <section>
            <div className="flex items-center justify-between pr-0.5">
                <h2 className="settings-group-label mb-0 pb-1.5">Recent notes</h2>
                <button
                    type="button"
                    onClick={onOpenNotes}
                    className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                    Open notes <ArrowUpRight className="size-3" />
                </button>
            </div>
            <div className="settings-group divide-y divide-border/65">
                {recentNotes.slice(0, 4).map((note) => (
                    <button
                        key={note.id}
                        type="button"
                        onClick={() =>
                            onNavigateTarget({
                                view: 'notes',
                                recordId: note.id,
                                projectId: note.projectId,
                            })
                        }
                        className="group flex w-full items-start gap-2.5 px-4 py-2.5 text-left transition-colors hover:bg-surface-hover/45"
                    >
                        {note.locked ? (
                            <LockKeyhole className="mt-0.5 size-3.5 shrink-0 text-warning" />
                        ) : (
                            <NotebookPen className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/75" />
                        )}
                        <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium text-foreground group-hover:text-primary">
                                {note.locked ? 'Locked note' : note.title || 'Untitled note'}
                            </div>
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                                {note.locked ? 'Protected content' : cleanHtml(note.content) || 'Empty note'}
                            </p>
                        </div>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground">
                            {formatRelative(note.updatedAt)}
                        </span>
                    </button>
                ))}
            </div>
        </section>
    );
}
