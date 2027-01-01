import { useEffect, useState } from 'react';
import { FolderMinus, Trash2 } from 'lucide-react';
import type { ProjectDeleteMode, ProjectRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { cn, friendlyError } from '@/lib/utils';

interface DeleteProjectDialogProps {
    project: ProjectRecord | null;
    onClose: () => void;
    onConfirm: (id: string, mode: ProjectDeleteMode) => Promise<void>;
}

/**
 * Calm, explicit two-option project deletion modal:
 * either detach all tasks/notes/documents/folders ("No project") or cascade them to Trash.
 */
export function DeleteProjectDialog({ project, onClose, onConfirm }: DeleteProjectDialogProps) {
    const [mode, setMode] = useState<ProjectDeleteMode>('detach');
    const [counts, setCounts] = useState<{ tasks: number; notes: number; documents: number } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!project) return;
        setMode('detach');
        setError('');
        setCounts({ tasks: project.taskCount, notes: project.noteCount, documents: 0 });
        let active = true;
        void Promise.all([
            window.devLedger.tasks.listPage({
                projectId: project.id,
                limit: 1,
                offset: 0,
                includeCompleted: true,
                includeArchived: true,
            }),
            window.devLedger.notes.listPage({
                projectId: project.id,
                limit: 1,
                offset: 0,
                includeLocked: true,
                includeArchived: true,
            }),
            window.devLedger.documents.listPage({
                projectId: project.id,
                limit: 1,
                offset: 0,
                includeArchived: true,
            }),
        ])
            .then(([t, n, d]) => {
                if (!active) return;
                setCounts({ tasks: t.total, notes: n.total, documents: d.total });
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [project]);

    async function handleConfirm() {
        if (!project || deleting) return;
        setDeleting(true);
        setError('');
        try {
            await onConfirm(project.id, mode);
            onClose();
        } catch (caught) {
            setError(friendlyError(caught, 'Project could not be deleted.'));
        } finally {
            setDeleting(false);
        }
    }

    const totalItems = counts ? counts.tasks + counts.notes + counts.documents : 0;

    return (
        <Dialog
            open={Boolean(project)}
            onOpenChange={(open) => {
                if (!open && !deleting) onClose();
            }}
        >
            <DialogContent className="w-[min(94vw,480px)] gap-5 p-6">
                <DialogHeader className="space-y-1.5">
                    <DialogTitle className="text-base font-semibold tracking-tight">
                        Delete “{project?.name}”?
                    </DialogTitle>
                    <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
                        {counts
                            ? totalItems > 0
                                ? `Contains ${counts.tasks} ${counts.tasks === 1 ? 'task' : 'tasks'}, ${counts.notes} ${counts.notes === 1 ? 'note' : 'notes'}, and ${counts.documents} ${counts.documents === 1 ? 'document' : 'documents'}. Choose what should happen to them.`
                                : 'This project has no tasks, notes, or documents. It will be moved to Trash.'
                            : 'Choose how to handle items inside this project.'}
                    </DialogDescription>
                </DialogHeader>

                <div role="radiogroup" aria-label="Project deletion mode" className="settings-group">
                    <label
                        className={cn(
                            'settings-row cursor-pointer items-start transition-colors hover:bg-surface-hover/40',
                            mode === 'detach' && 'bg-accent/45',
                        )}
                    >
                        <input
                            type="radio"
                            name="project-delete-mode"
                            value="detach"
                            checked={mode === 'detach'}
                            onChange={() => setMode('detach')}
                            className="mt-1 size-3.5 shrink-0 accent-primary"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                                <FolderMinus className="size-3.5 text-muted-foreground" aria-hidden="true" />
                                <span className="settings-row-title">Keep items without a project</span>
                            </div>
                            <p className="settings-row-desc">
                                Tasks, notes, documents, and folders stay active with no project selected.
                                Only the project moves to Trash.
                            </p>
                        </div>
                    </label>

                    <label
                        className={cn(
                            'settings-row cursor-pointer items-start border-t border-border/70 transition-colors hover:bg-surface-hover/40',
                            mode === 'cascade' && 'bg-danger-subtle/35',
                        )}
                    >
                        <input
                            type="radio"
                            name="project-delete-mode"
                            value="cascade"
                            checked={mode === 'cascade'}
                            onChange={() => setMode('cascade')}
                            className="mt-1 size-3.5 shrink-0 accent-destructive"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                                <Trash2 className="size-3.5 text-danger-foreground" aria-hidden="true" />
                                <span className="settings-row-title">
                                    Move project and all items to Trash
                                </span>
                            </div>
                            <p className="settings-row-desc">
                                Moves tasks, unlocked notes, documents, and folders to Trash together so you
                                can restore them as a group. Vault-locked notes are safely unassigned instead.
                            </p>
                        </div>
                    </label>
                </div>

                {error && (
                    <p role="alert" className="text-xs text-danger-foreground">
                        {error}
                    </p>
                )}

                <DialogFooter className="gap-2 sm:gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={deleting}
                        onClick={onClose}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="h-8 text-xs"
                        disabled={deleting}
                        onClick={() => void handleConfirm()}
                    >
                        {deleting
                            ? 'Deleting…'
                            : mode === 'cascade'
                              ? 'Delete project & items'
                              : 'Delete project only'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
