import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, FileCode2, Pencil, Plus, Trash2 } from 'lucide-react';
import type { NoteTemplateRecord } from '@shared/contracts';
import { useConfirm } from '@/components/shared/confirm-context';
import { TemplatesSettingsSkeleton } from '@/components/shared/PageSkeletons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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
        <div className="space-y-6">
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

            {/* 1. Custom Templates */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Custom templates</p>
                    <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {loading ? '—' : custom.length}
                    </span>
                </div>
                <div className="settings-group">
                    <div className="settings-row">
                        <div className="min-w-0 flex-1 space-y-0.5">
                            <p className="settings-row-title">Reusable note blueprints</p>
                            <p className="settings-row-desc">
                                Available inside any note via{' '}
                                <code className="rounded bg-surface-subtle px-1 py-0.5 font-mono text-[11px] text-foreground">
                                    /template
                                </code>
                                .
                            </p>
                        </div>
                        <Button
                            type="button"
                            size="sm"
                            className="h-8 gap-1.5 text-xs"
                            onClick={() => openCreate()}
                        >
                            <Plus className="size-3.5" aria-hidden="true" />
                            New template
                        </Button>
                    </div>

                    {loading ? (
                        <div className="border-t border-border/70">
                            <TemplatesSettingsSkeleton count={3} />
                        </div>
                    ) : custom.length ? (
                        <div className="divide-y divide-border/70 border-t border-border/70">
                            {custom.map((item) => (
                                <div key={item.id} className="settings-row">
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                        <div className="flex items-baseline gap-2">
                                            <span className="truncate settings-row-title">{item.name}</span>
                                            <span className="shrink-0 text-[11px] text-muted-foreground">
                                                {item.category}
                                            </span>
                                        </div>
                                        {item.description && (
                                            <p className="truncate settings-row-desc">{item.description}</p>
                                        )}
                                    </div>
                                    <div className="flex shrink-0 items-center gap-0.5">
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="size-7 text-muted-foreground hover:text-foreground"
                                            aria-label={`Edit ${item.name}`}
                                            onClick={() => openEdit(item)}
                                        >
                                            <Pencil className="size-3.5" />
                                        </Button>
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="size-7 text-muted-foreground hover:text-danger-foreground"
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
                        <div className="flex items-center gap-3 border-t border-border/70 px-4 py-5 text-xs text-muted-foreground">
                            <FileCode2 className="size-4 shrink-0 opacity-60" aria-hidden="true" />
                            <span>
                                No custom templates yet. Create one above or duplicate a built-in structure
                                below.
                            </span>
                        </div>
                    )}
                </div>
            </section>

            {/* 2. Built-in Engineering Templates */}
            <section>
                <div className="flex items-center justify-between pr-0.5">
                    <p className="settings-group-label">Built-in developer templates</p>
                    <span className="mb-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {loading ? '—' : builtIn.length}
                    </span>
                </div>
                <div className="settings-group">
                    {loading ? (
                        <TemplatesSettingsSkeleton count={4} />
                    ) : (
                        builtIn.map((item) => (
                            <div key={item.id} className="settings-row">
                                <div className="min-w-0 flex-1 space-y-0.5">
                                    <div className="flex items-baseline gap-2">
                                        <p className="truncate settings-row-title">{item.name}</p>
                                        <span className="shrink-0 text-[11px] text-muted-foreground">
                                            {item.category}
                                        </span>
                                    </div>
                                    <p className="truncate settings-row-desc">{item.description}</p>
                                </div>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 shrink-0 gap-1.5 text-xs"
                                    onClick={() => openCreate(item)}
                                >
                                    <Copy className="size-3.5" aria-hidden="true" />
                                    Duplicate & customize
                                </Button>
                            </div>
                        ))
                    )}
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
