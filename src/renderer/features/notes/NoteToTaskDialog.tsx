import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowUpRight, ListPlus } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectRecord, TaskFromNoteResult, TaskPriority } from '@shared/contracts';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { friendlyError } from '@/lib/utils';

export interface NoteToTaskDraft {
    noteId: string;
    noteTitle: string;
    defaultProjectId: string;
    title: string;
    snippet?: string | undefined;
    sourceBlockId?: string | undefined;
    onLinked?: ((taskId: string, blockId?: string) => void) | undefined;
}

interface NoteToTaskDialogProps {
    draft: NoteToTaskDraft | null;
    onClose: () => void;
    onOpenTask: (taskId: string, projectId: string) => void;
}

/**
 * Dialog converting a note, highlight selection, or checklist item into an atomic linked Task.
 */
export function NoteToTaskDialog({ draft, onClose, onOpenTask }: NoteToTaskDialogProps) {
    const [projects, setProjects] = useState<ProjectRecord[]>([]);
    const [projectId, setProjectId] = useState('');
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [priority, setPriority] = useState<TaskPriority>('medium');
    const [dueDate, setDueDate] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [duplicateId, setDuplicateId] = useState<string | null>(null);

    useEffect(() => {
        if (!draft) return;
        setProjectId(draft.defaultProjectId);
        setTitle(draft.title);
        setDescription(
            draft.snippet
                ? `From note "${draft.noteTitle || 'Untitled note'}":\n\n${draft.snippet}`
                : `Created from note "${draft.noteTitle || 'Untitled note'}"`,
        );
        setPriority('medium');
        setDueDate('');
        setError('');
        setDuplicateId(null);

        let active = true;
        void window.devLedger.projects
            .listPage({ limit: 100, offset: 0 })
            .then((page) => {
                if (!active) return;
                setProjects(page.items);
                if (!draft.defaultProjectId && page.items.length === 1) {
                    setProjectId(page.items[0]!.id);
                }
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, [draft]);

    async function submit(allowDuplicate = false) {
        if (!draft) return;
        if (!projectId) {
            setError('Choose a project before creating this task.');
            return;
        }
        if (!title.trim()) {
            setError('Task title is required.');
            return;
        }
        setSaving(true);
        setError('');
        try {
            const result: TaskFromNoteResult = await window.devLedger.tasks.createFromNote({
                noteId: draft.noteId,
                projectId,
                title: title.trim(),
                description: description.trim(),
                priority,
                dueDate: dueDate.trim() || null,
                ...(draft.sourceBlockId ? { sourceBlockId: draft.sourceBlockId } : {}),
                ...(draft.snippet ? { sourceSnippet: draft.snippet } : {}),
                ...(allowDuplicate ? { allowDuplicate: true } : {}),
            });
            if (result.duplicateOfTaskId) {
                setDuplicateId(result.duplicateOfTaskId);
                draft.onLinked?.(result.task.id, draft.sourceBlockId);
                return;
            }
            draft.onLinked?.(result.task.id, draft.sourceBlockId);
            onClose();
            toast.success(`Created task "${result.task.title}"`, {
                action: {
                    label: 'Open task',
                    onClick: () => onOpenTask(result.task.id, result.task.projectId ?? projectId),
                },
            });
        } catch (caught) {
            setError(friendlyError(caught, 'Task could not be created from note.'));
        } finally {
            setSaving(false);
        }
    }

    return (
        <Dialog open={Boolean(draft)} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="w-[min(94vw,520px)]">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <ListPlus className="size-4 text-primary" />
                        Create task from note
                    </DialogTitle>
                    <DialogDescription>
                        Creates a linked action item pointing back to “{draft?.noteTitle || 'Untitled note'}”.
                    </DialogDescription>
                </DialogHeader>

                {duplicateId && (
                    <Alert variant="warning">
                        <AlertTriangle className="size-4" />
                        <AlertDescription className="space-y-2 text-xs">
                            <p className="font-medium">This checklist item is already linked to a task.</p>
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 text-xs"
                                    onClick={() => {
                                        onClose();
                                        onOpenTask(duplicateId, projectId);
                                    }}
                                >
                                    Open existing task
                                    <ArrowUpRight className="size-3" />
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-xs"
                                    disabled={saving}
                                    onClick={() => void submit(true)}
                                >
                                    Create another copy anyway
                                </Button>
                            </div>
                        </AlertDescription>
                    </Alert>
                )}

                {error && (
                    <Alert variant="destructive">
                        <AlertTriangle className="size-4" />
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}

                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        void submit(false);
                    }}
                    className="space-y-3.5 text-xs"
                >
                    <div className="space-y-1.5">
                        <Label htmlFor="note-to-task-title">Task title</Label>
                        <Input
                            id="note-to-task-title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            maxLength={240}
                            autoFocus
                            required
                        />
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1.5 sm:col-span-2">
                            <Label htmlFor="note-to-task-project">Project</Label>
                            <NativeSelect
                                id="note-to-task-project"
                                value={projectId}
                                onChange={(e) => setProjectId(e.target.value)}
                                className="h-9 w-full text-xs"
                            >
                                <NativeSelectOption value="">Select a project…</NativeSelectOption>
                                {projects.map((proj) => (
                                    <NativeSelectOption key={proj.id} value={proj.id}>
                                        {proj.name}
                                    </NativeSelectOption>
                                ))}
                            </NativeSelect>
                        </div>

                        <div className="space-y-1.5">
                            <Label htmlFor="note-to-task-priority">Priority</Label>
                            <NativeSelect
                                id="note-to-task-priority"
                                value={priority}
                                onChange={(e) => setPriority(e.target.value as TaskPriority)}
                                className="h-9 w-full text-xs"
                            >
                                <NativeSelectOption value="low">Low</NativeSelectOption>
                                <NativeSelectOption value="medium">Medium</NativeSelectOption>
                                <NativeSelectOption value="high">High</NativeSelectOption>
                                <NativeSelectOption value="urgent">Urgent</NativeSelectOption>
                            </NativeSelect>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="note-to-task-due">Due date (optional)</Label>
                        <Input
                            id="note-to-task-due"
                            type="date"
                            value={dueDate}
                            onChange={(e) => setDueDate(e.target.value)}
                            className="h-9 text-xs"
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="note-to-task-desc">Context</Label>
                        <Textarea
                            id="note-to-task-desc"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            rows={3}
                            maxLength={10000}
                            className="text-xs"
                        />
                    </div>

                    <DialogFooter className="pt-1">
                        <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
                            Cancel
                        </Button>
                        <Button type="submit" disabled={saving}>
                            {saving ? 'Creating…' : 'Create linked task'}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}
