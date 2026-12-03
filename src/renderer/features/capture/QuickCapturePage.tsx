import { useEffect, useState } from 'react';
import { AlertTriangle, CheckSquare2, Clock3, NotebookPen } from 'lucide-react';
import type { NoteInput, TaskInput, TaskPriority } from '@shared/contracts';
import { RemoteRecordPicker } from '@/components/shared/RemoteRecordPicker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { friendlyError } from '@/lib/utils';

type CaptureMode = 'note' | 'task' | 'task-timer';

interface Props {
    onSave: (input: NoteInput) => Promise<void>;
    onSaveTask: (input: TaskInput & { startTimer?: boolean | undefined }) => Promise<void>;
}

export function QuickCapturePage({ onSave, onSaveTask }: Props) {
    const [mode, setMode] = useState<CaptureMode>('note');
    const [projectId, setProjectId] = useState('');
    const [projectLabel, setProjectLabel] = useState<string | undefined>(undefined);
    const [title, setTitle] = useState('');
    const [content, setContent] = useState('');
    const [priority, setPriority] = useState<TaskPriority>('medium');
    const [dueDate, setDueDate] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let active = true;
        void window.devLedger.projects
            .listPage({ limit: 1, offset: 0 })
            .then((page) => {
                if (!active || page.items.length === 0) return;
                setProjectId((cur) => cur || page.items[0]!.id);
                setProjectLabel((cur) => cur ?? page.items[0]!.name);
            })
            .catch(() => undefined);
        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        const handler = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey)) return;
            if (event.key === '1') {
                event.preventDefault();
                setMode('note');
            } else if (event.key === '2') {
                event.preventDefault();
                setMode('task');
            } else if (event.key === '3') {
                event.preventDefault();
                setMode('task-timer');
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setError('');
        if (mode === 'note') {
            if (!content.trim()) {
                setError('Add a note before saving.');
                return;
            }
            setBusy(true);
            try {
                await onSave({
                    title: title.trim() || 'Quick capture',
                    content,
                    projectId: projectId || null,
                });
            } catch (caught) {
                setError(friendlyError(caught, 'Quick capture note could not be saved.'));
                setBusy(false);
            }
            return;
        }

        if (!title.trim()) {
            setError('Task title is required.');
            return;
        }
        if (!projectId) {
            setError('Create or choose a project before creating a task.');
            return;
        }
        setBusy(true);
        try {
            await onSaveTask({
                projectId,
                title: title.trim(),
                description: content.trim(),
                priority,
                dueDate: dueDate || null,
                startTimer: mode === 'task-timer',
            });
        } catch (caught) {
            setError(friendlyError(caught, 'Quick capture task could not be created.'));
            setBusy(false);
        }
    }

    const modeOptions: Array<{ id: CaptureMode; label: string; icon: typeof NotebookPen; hint: string }> = [
        { id: 'note', label: 'Note', icon: NotebookPen, hint: 'Ctrl+1' },
        { id: 'task', label: 'Task', icon: CheckSquare2, hint: 'Ctrl+2' },
        { id: 'task-timer', label: 'Task timer', icon: Clock3, hint: 'Ctrl+3' },
    ];

    return (
        <main className="h-full overflow-y-auto bg-background px-4 py-4">
            <div className="flex min-h-full items-center justify-center">
                <form
                    onSubmit={(e) => void submit(e)}
                    className="mx-auto w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm"
                >
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <h1 className="text-sm font-semibold">Quick capture</h1>
                            <p className="text-xs text-muted-foreground">
                                Save a note or launch a tracked task directly into your workspace.
                            </p>
                        </div>
                    </div>

                    <div
                        role="group"
                        aria-label="Capture mode"
                        className="grid grid-cols-3 gap-1 rounded-lg border border-border/80 bg-surface-subtle p-1"
                    >
                        {modeOptions.map((option) => {
                            const Icon = option.icon;
                            const active = mode === option.id;
                            return (
                                <button
                                    key={option.id}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => {
                                        setMode(option.id);
                                        setError('');
                                    }}
                                    className={`flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                        active
                                            ? 'bg-background text-foreground shadow-xs'
                                            : 'text-muted-foreground hover:text-foreground'
                                    }`}
                                >
                                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>{option.label}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="capture-project">Project</Label>
                        <RemoteRecordPicker
                            id="capture-project"
                            entityType="project"
                            value={projectId}
                            selectedLabel={projectLabel}
                            onValueChange={setProjectId}
                            onChoiceChange={(choice) => setProjectLabel(choice?.label)}
                            placeholder={mode === 'note' ? 'General note' : 'Select project'}
                            className="w-full"
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="capture-task-title">
                            {mode === 'note' ? 'Note title' : 'Task title'}
                        </Label>
                        <Input
                            id="capture-task-title"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder={mode === 'note' ? 'Optional short title…' : 'What needs to be done?'}
                            maxLength={240}
                            autoFocus
                        />
                    </div>

                    {mode !== 'note' && (
                        <div className="grid grid-cols-2 gap-3">
                            <div className="space-y-1.5">
                                <Label htmlFor="capture-priority">Priority</Label>
                                <NativeSelect
                                    id="capture-priority"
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
                            <div className="space-y-1.5">
                                <Label htmlFor="capture-due-date">Due date</Label>
                                <Input
                                    id="capture-due-date"
                                    type="date"
                                    value={dueDate}
                                    onChange={(e) => setDueDate(e.target.value)}
                                    className="h-9 text-xs"
                                />
                            </div>
                        </div>
                    )}

                    <div className="space-y-1.5">
                        <Label htmlFor="capture-content">
                            {mode === 'note' ? 'Note' : 'Description (optional)'}
                        </Label>
                        <Textarea
                            id="capture-content"
                            rows={mode === 'note' ? 4 : 2}
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder={
                                mode === 'note'
                                    ? 'Write a note, decision, or follow-up…'
                                    : 'Context, links, or notes…'
                            }
                        />
                    </div>

                    {error && (
                        <Alert variant="destructive">
                            <AlertTriangle className="size-4" />
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    )}

                    <div className="flex justify-end gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => window.close()}
                        >
                            Cancel
                        </Button>
                        <Button type="submit" size="sm" disabled={busy}>
                            {busy
                                ? 'Saving…'
                                : mode === 'note'
                                  ? 'Save note'
                                  : mode === 'task-timer'
                                    ? 'Create task & start timer'
                                    : 'Create task'}
                        </Button>
                    </div>
                </form>
            </div>
        </main>
    );
}
