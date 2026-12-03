import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, FileCode2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { NoteTemplateRecord } from '@shared/contracts';
import { useConfirm } from '@/components/shared/confirm-context';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { friendlyError } from '@/lib/utils';

export function SettingsTemplatesTab() {
    const confirm = useConfirm();
    const [templates, setTemplates] = useState<NoteTemplateRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [dialogOpen, setDialogOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [name, setName] = useState('');
    const [category, setCategory] = useState('Custom');
    const [description, setDescription] = useState('');
    const [contentMarkdown, setContentMarkdown] = useState('');
    const [saving, setSaving] = useState(false);

    const loadTemplates = useCallback(async () => {
        setLoading(true);
        try {
            const list = await window.devLedger.templates.list();
            setTemplates(list);
            setError('');
        } catch (caught) {
            setError(friendlyError(caught, 'Templates could not be loaded.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadTemplates();
    }, [loadTemplates]);

    function openCreate(seed?: NoteTemplateRecord) {
        setEditingId(null);
        setName(seed ? `${seed.name} (Copy)` : '');
        setCategory(seed ? seed.category : 'Custom');
        setDescription(seed ? seed.description : '');
        setContentMarkdown(seed ? seed.contentMarkdown : '## Overview\n\n- ');
        setError('');
        setDialogOpen(true);
    }

    function openEdit(template: NoteTemplateRecord) {
        setEditingId(template.id);
        setName(template.name);
        setCategory(template.category);
        setDescription(template.description);
        setContentMarkdown(template.contentMarkdown);
        setError('');
        setDialogOpen(true);
    }

    async function handleSave(event: React.FormEvent) {
        event.preventDefault();
        if (!name.trim() || !contentMarkdown.trim()) {
            setError('Template name and markdown body are required.');
            return;
        }
        setSaving(true);
        setError('');
        setNotice('');
        try {
            if (editingId) {
                await window.devLedger.templates.update(editingId, {
                    name: name.trim(),
                    category: category.trim() || 'Custom',
                    description: description.trim(),
                    contentMarkdown,
                });
                setNotice('Template updated.');
            } else {
                await window.devLedger.templates.create({
                    name: name.trim(),
                    category: category.trim() || 'Custom',
                    description: description.trim(),
                    contentMarkdown,
                });
                setNotice('Custom template created.');
            }
            setDialogOpen(false);
            await loadTemplates();
        } catch (caught) {
            setError(friendlyError(caught, 'Template could not be saved.'));
        } finally {
            setSaving(false);
        }
    }

    async function handleDelete(template: NoteTemplateRecord) {
        if (
            !(await confirm({
                title: 'Delete template?',
                description: `Delete “${template.name}”? Existing notes created from it remain unchanged.`,
                confirmLabel: 'Delete template',
                destructive: true,
            }))
        ) {
            return;
        }
        try {
            await window.devLedger.templates.remove(template.id);
            setNotice(`Deleted “${template.name}”.`);
            await loadTemplates();
        } catch (caught) {
            setError(friendlyError(caught, 'Template could not be deleted.'));
        }
    }

    const builtIn = templates.filter((item) => item.builtIn);
    const custom = templates.filter((item) => !item.builtIn);

    return (
        <div className="space-y-5 text-xs">
            {error && (
                <Alert variant="destructive">
                    <AlertTriangle className="size-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {notice && (
                <Alert variant="success" role="status">
                    <CheckCircle2 className="size-4" />
                    <AlertDescription>{notice}</AlertDescription>
                </Alert>
            )}

            <section className="workspace-surface space-y-4 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/75 pb-4">
                    <div className="space-y-0.5">
                        <h2 className="text-sm font-semibold">Custom note templates</h2>
                        <p className="text-muted-foreground">
                            Create reusable Markdown templates available in Notes via{' '}
                            <code className="rounded bg-surface-subtle px-1 py-0.5">/template</code>.
                        </p>
                    </div>
                    <Button type="button" size="sm" onClick={() => openCreate()}>
                        <Plus className="size-3.5" />
                        New template
                    </Button>
                </div>

                {loading ? (
                    <div role="status" aria-label="Loading templates" className="space-y-2.5">
                        {Array.from({ length: 3 }).map((_, index) => (
                            <Skeleton key={index} className="h-14 w-full rounded-xl" />
                        ))}
                    </div>
                ) : custom.length ? (
                    <div className="divide-y divide-border/75 rounded-xl border border-border/80 bg-card">
                        {custom.map((item) => (
                            <div key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                                <div className="min-w-0 space-y-1">
                                    <div className="flex items-center gap-2">
                                        <span className="truncate text-sm font-medium text-foreground">
                                            {item.name}
                                        </span>
                                        <Badge variant="secondary">{item.category}</Badge>
                                    </div>
                                    {item.description && (
                                        <p className="text-muted-foreground">{item.description}</p>
                                    )}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="size-8"
                                        aria-label={`Edit ${item.name}`}
                                        onClick={() => openEdit(item)}
                                    >
                                        <Pencil className="size-3.5" />
                                    </Button>
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant="ghost"
                                        className="size-8 text-muted-foreground hover:text-danger"
                                        aria-label={`Delete ${item.name}`}
                                        onClick={() => void handleDelete(item)}
                                    >
                                        <Trash2 className="size-3.5" />
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <Empty className="py-8">
                        <EmptyHeader>
                            <EmptyMedia variant="icon">
                                <FileCode2 className="size-5" />
                            </EmptyMedia>
                            <EmptyTitle className="text-sm">No custom templates yet</EmptyTitle>
                            <EmptyDescription>
                                Create one from scratch or duplicate a built-in engineering template below.
                            </EmptyDescription>
                        </EmptyHeader>
                    </Empty>
                )}
            </section>

            <section className="workspace-surface space-y-4 p-6">
                <div className="space-y-0.5 border-b border-border/75 pb-3.5">
                    <h2 className="text-sm font-semibold">Built-in developer templates</h2>
                    <p className="text-muted-foreground">
                        Standard engineering structures ready in every note; duplicate any to customize.
                    </p>
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                    {builtIn.map((item) => (
                        <div
                            key={item.id}
                            className="flex flex-col justify-between gap-3 rounded-xl border border-border/80 bg-surface-subtle/25 p-4"
                        >
                            <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="font-semibold text-foreground">{item.name}</p>
                                    <Badge variant="outline">{item.category}</Badge>
                                </div>
                                <p className="text-muted-foreground">{item.description}</p>
                            </div>
                            <div className="flex justify-end">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openCreate(item)}
                                >
                                    <Copy className="size-3.5" />
                                    Duplicate & customize
                                </Button>
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
                <DialogContent className="w-[min(94vw,680px)]">
                    <DialogHeader>
                        <DialogTitle>{editingId ? 'Edit template' : 'New note template'}</DialogTitle>
                        <DialogDescription>
                            Write Markdown headings, checklists, callouts, or code blocks to insert via{' '}
                            <code>/template</code>.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={(e) => void handleSave(e)} className="space-y-4 text-xs">
                        <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                            <div className="space-y-1.5">
                                <Label htmlFor="template-name">Name</Label>
                                <Input
                                    id="template-name"
                                    value={name}
                                    onChange={(e) => setName(e.target.value)}
                                    placeholder="e.g. Service Runbook"
                                    maxLength={120}
                                    required
                                />
                            </div>
                            <div className="space-y-1.5">
                                <Label htmlFor="template-category">Category</Label>
                                <Input
                                    id="template-category"
                                    value={category}
                                    onChange={(e) => setCategory(e.target.value)}
                                    placeholder="Operations"
                                    maxLength={60}
                                />
                            </div>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="template-description">Description</Label>
                            <Input
                                id="template-description"
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Short summary shown in slash menu"
                                maxLength={300}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="template-markdown">Markdown content</Label>
                            <Textarea
                                id="template-markdown"
                                value={contentMarkdown}
                                onChange={(e) => setContentMarkdown(e.target.value)}
                                rows={12}
                                className="font-mono text-xs"
                                required
                            />
                        </div>
                        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                            <Button
                                type="button"
                                variant="outline"
                                disabled={saving}
                                onClick={() => setDialogOpen(false)}
                            >
                                Cancel
                            </Button>
                            <Button type="submit" disabled={saving}>
                                {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create template'}
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
