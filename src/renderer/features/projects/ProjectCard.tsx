import {
    Archive,
    ArrowUpRight,
    Download,
    FolderKanban,
    MoreHorizontal,
    Pencil,
    RotateCcw,
    Trash2,
} from 'lucide-react';
import type { ProjectRecord, ProjectStatus } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { formatRelative } from '@/lib/utils';

const STATUS_DOT: Record<ProjectStatus, string> = {
    active: 'bg-success',
    on_hold: 'bg-warning',
    completed: 'bg-primary',
    archived: 'bg-muted-foreground/55',
};

interface ProjectCardProps {
    project: ProjectRecord;
    onInspect: (project: ProjectRecord) => void;
    onEdit: (project: ProjectRecord) => void;
    onExport: (id: string) => void;
    onArchive: (id: string) => void;
    onRestore: (id: string) => void;
    onDelete: (project: ProjectRecord) => void;
}

export function ProjectCard({
    project,
    onInspect,
    onEdit,
    onExport,
    onArchive,
    onRestore,
    onDelete,
}: ProjectCardProps) {
    const done = Math.max(0, project.taskCount - project.openTaskCount);
    const pct = project.taskCount > 0 ? Math.round((done / project.taskCount) * 100) : 0;

    return (
        <article
            onClick={() => onInspect(project)}
            className="settings-group group flex cursor-pointer flex-col justify-between p-4 transition-colors hover:bg-surface-hover/40"
        >
            <div>
                <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="inline-flex shrink-0 items-center gap-1.5 font-medium capitalize text-foreground/85">
                            <span
                                aria-hidden="true"
                                className={`size-1.5 rounded-full ${STATUS_DOT[project.status]}`}
                            />
                            {project.status.replaceAll('_', ' ')}
                        </span>
                        <span aria-hidden="true" className="opacity-40">
                            ·
                        </span>
                        <span className="truncate">
                            {project.type === 'greenfield' ? 'Greenfield' : 'Ongoing'}
                        </span>
                    </div>
                    <div onClick={(event) => event.stopPropagation()}>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button
                                    variant="ghost"
                                    size="icon"
                                    className="size-7 text-muted-foreground opacity-75 hover:text-foreground group-hover:opacity-100"
                                    aria-label={`Actions for ${project.name}`}
                                >
                                    <MoreHorizontal className="size-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem onSelect={() => onInspect(project)}>
                                    <FolderKanban className="size-3.5" />
                                    Inspect hub
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onEdit(project)}>
                                    <Pencil className="size-3.5" />
                                    Edit project
                                </DropdownMenuItem>
                                <DropdownMenuItem onSelect={() => onExport(project.id)}>
                                    <Download className="size-3.5" />
                                    Export project
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                {project.status === 'archived' ? (
                                    <DropdownMenuItem onSelect={() => onRestore(project.id)}>
                                        <RotateCcw className="size-3.5" />
                                        Restore project
                                    </DropdownMenuItem>
                                ) : (
                                    <DropdownMenuItem onSelect={() => onArchive(project.id)}>
                                        <Archive className="size-3.5" />
                                        Archive project
                                    </DropdownMenuItem>
                                )}
                                <DropdownMenuItem variant="destructive" onSelect={() => onDelete(project)}>
                                    <Trash2 className="size-3.5" />
                                    Delete project
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                </div>

                <h2 className="mt-2.5 text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                    <button
                        type="button"
                        onClick={(event) => {
                            event.stopPropagation();
                            onInspect(project);
                        }}
                        className="block w-full cursor-pointer truncate rounded-sm text-left transition-colors group-hover:text-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        {project.name}
                    </button>
                </h2>
                {project.description && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {project.description}
                    </p>
                )}
            </div>

            <div className="mt-4 space-y-2 border-t border-border/65 pt-3">
                {project.taskCount > 0 ? (
                    <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                            <span>
                                {done} of {project.taskCount} tasks done
                            </span>
                            <span className="font-mono">{pct}%</span>
                        </div>
                        <div
                            role="progressbar"
                            aria-label="Project completion"
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            className="h-1 overflow-hidden rounded-full bg-surface-subtle"
                        >
                            <div
                                className="h-full rounded-full bg-primary/80 transition-all"
                                style={{ width: `${pct}%` }}
                            />
                        </div>
                    </div>
                ) : (
                    <p className="text-[11px] text-muted-foreground">No tasks queued yet</p>
                )}
                <div className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground">
                    <span>
                        {project.openTaskCount} open · {project.noteCount} notes
                    </span>
                    <span className="inline-flex items-center gap-1">
                        {formatRelative(project.updatedAt)}
                        <ArrowUpRight className="size-3 opacity-0 transition-opacity group-hover:opacity-80 group-focus-within:opacity-80" />
                    </span>
                </div>
            </div>
        </article>
    );
}
