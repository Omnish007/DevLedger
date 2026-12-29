import { useEffect, useMemo, useRef, useState } from 'react';
import {
    AlertCircle,
    ArrowLeft,
    CheckSquare,
    Code2,
    FileCode2,
    GitBranch,
    Lock,
    MessageSquareQuote,
    RefreshCw,
    Search,
    Settings2,
    Table,
} from 'lucide-react';
import type { NoteTemplateRecord } from '@shared/contracts';
import { Button } from '@/components/ui/button';
import { cn, friendlyError } from '@/lib/utils';

export type SlashActionId = 'template' | 'callout' | 'code' | 'checklist' | 'table' | 'mermaid' | 'secret';

export interface SlashCommandItem {
    id: SlashActionId;
    command: string;
    title: string;
    description: string;
    keywords: readonly string[];
    badge?: string;
}

const ACTION_ICONS: Record<SlashActionId, typeof FileCode2> = {
    template: FileCode2,
    callout: MessageSquareQuote,
    code: Code2,
    checklist: CheckSquare,
    table: Table,
    mermaid: GitBranch,
    secret: Lock,
};

export interface SlashMenuControllerState {
    mode: 'commands' | 'templates';
    query: string;
    items: SlashCommandItem[];
    selectedIndex: number;
    onSelectCommand: (item: SlashCommandItem) => void;
    onSelectTemplate: (template: NoteTemplateRecord) => void;
    onBackToCommands: () => void;
    onClose: () => void;
    onOpenTemplateSettings?: (() => void) | undefined;
    loadTemplates: () => Promise<NoteTemplateRecord[]>;
}

/**
 * Interactive floating slash menu supporting command selection and template picking.
 */
export function SlashCommandMenu({ state }: { state: SlashMenuControllerState }) {
    const [templates, setTemplates] = useState<NoteTemplateRecord[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(false);
    const [templatesError, setTemplatesError] = useState('');
    const [templateQuery, setTemplateQuery] = useState('');
    const [templateIndex, setTemplateIndex] = useState(0);
    const [reloadTick, setReloadTick] = useState(0);
    const listRef = useRef<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const loadTemplatesFn = state.loadTemplates;

    useEffect(() => {
        if (state.mode !== 'templates') return;
        let active = true;
        setTemplateQuery('');
        setTemplateIndex(0);
        setLoadingTemplates(true);
        setTemplatesError('');
        void loadTemplatesFn()
            .then((list) => {
                if (!active) return;
                setTemplates(list);
                setTemplateIndex(0);
            })
            .catch((caught) => {
                if (!active) return;
                setTemplatesError(friendlyError(caught, 'Templates could not be loaded.'));
            })
            .finally(() => {
                if (active) setLoadingTemplates(false);
            });
        const focusTimerId = window.setTimeout(() => searchInputRef.current?.focus(), 0);
        return () => {
            active = false;
            window.clearTimeout(focusTimerId);
        };
    }, [state.mode, reloadTick, loadTemplatesFn]);

    const filteredTemplates = useMemo(() => {
        const needle = templateQuery.trim().toLowerCase();
        if (!needle) return templates;
        return templates.filter((tpl) => {
            const hay = [tpl.name, tpl.category, tpl.description, ...(tpl.keywords ?? [])]
                .join(' ')
                .toLowerCase();
            return hay.includes(needle);
        });
    }, [templates, templateQuery]);

    useEffect(() => {
        const activeButton = listRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
        activeButton?.scrollIntoView({ block: 'nearest' });
    }, [state.selectedIndex, templateIndex, state.mode, state.items.length, filteredTemplates.length]);

    function handleTemplateKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            state.onClose();
            return;
        }
        if (event.key === 'Backspace' && templateQuery === '') {
            event.preventDefault();
            state.onBackToCommands();
            return;
        }
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (filteredTemplates.length > 0) {
                setTemplateIndex((prev) => (prev + 1) % filteredTemplates.length);
            }
            return;
        }
        if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (filteredTemplates.length > 0) {
                setTemplateIndex((prev) => (prev - 1 + filteredTemplates.length) % filteredTemplates.length);
            }
            return;
        }
        if (event.key === 'Enter') {
            const chosen = filteredTemplates[templateIndex];
            if (!chosen) return;
            event.preventDefault();
            event.stopPropagation();
            state.onSelectTemplate(chosen);
        }
    }

    if (state.mode === 'templates') {
        return (
            <div
                className="flex flex-col overflow-hidden rounded-xl border border-border/90 bg-popover text-popover-foreground shadow-[var(--shadow-popover)]"
                role="dialog"
                aria-label="Insert note template"
            >
                <div className="flex items-center gap-1.5 border-b border-border/70 px-2.5 py-2">
                    <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-6 shrink-0"
                        onClick={state.onBackToCommands}
                        aria-label="Back to slash commands"
                    >
                        <ArrowLeft className="size-3.5" />
                    </Button>
                    <Search className="size-3.5 shrink-0 text-muted-foreground" />
                    <input
                        ref={searchInputRef}
                        type="text"
                        value={templateQuery}
                        onChange={(e) => {
                            setTemplateQuery(e.target.value);
                            setTemplateIndex(0);
                        }}
                        onKeyDown={handleTemplateKeyDown}
                        placeholder="Search templates (ADR, RFC, Incident…)"
                        aria-label="Filter note templates"
                        className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                    />
                </div>

                <div ref={listRef} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
                    {loadingTemplates ? (
                        <div className="px-3 py-6 text-center text-xs text-muted-foreground">
                            Loading templates…
                        </div>
                    ) : templatesError ? (
                        <div className="space-y-2 p-2.5 text-xs">
                            <div className="flex items-center gap-1.5 text-danger">
                                <AlertCircle className="size-3.5 shrink-0" />
                                <span>{templatesError}</span>
                            </div>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => setReloadTick((tick) => tick + 1)}
                            >
                                <RefreshCw className="size-3" />
                                Retry
                            </Button>
                        </div>
                    ) : filteredTemplates.length === 0 ? (
                        <div className="space-y-2 px-3 py-6 text-center text-xs text-muted-foreground">
                            <p>No templates match “{templateQuery}”.</p>
                            {state.onOpenTemplateSettings && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs"
                                    onClick={() => {
                                        state.onClose();
                                        state.onOpenTemplateSettings?.();
                                    }}
                                >
                                    <Settings2 className="size-3" />
                                    Manage templates in Settings
                                </Button>
                            )}
                        </div>
                    ) : (
                        filteredTemplates.map((tpl, idx) => {
                            const selected = idx === templateIndex;
                            return (
                                <button
                                    key={tpl.id}
                                    type="button"
                                    role="option"
                                    aria-selected={selected}
                                    onMouseEnter={() => setTemplateIndex(idx)}
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                        state.onSelectTemplate(tpl);
                                    }}
                                    className={cn(
                                        'flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                                        selected
                                            ? 'bg-accent text-accent-foreground ring-1 ring-border/70'
                                            : 'hover:bg-accent/55',
                                    )}
                                >
                                    <div className="min-w-0">
                                        <p className="truncate font-medium">{tpl.name}</p>
                                        {tpl.description && (
                                            <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                                                {tpl.description}
                                            </p>
                                        )}
                                    </div>
                                    <span className="shrink-0 rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                        {tpl.builtIn ? tpl.category : 'Custom'}
                                    </span>
                                </button>
                            );
                        })
                    )}
                </div>

                {state.onOpenTemplateSettings && (
                    <div className="flex items-center justify-between border-t border-border/70 bg-surface-subtle/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                        <span>Enter to insert · Esc to close</span>
                        <button
                            type="button"
                            onMouseDown={(e) => {
                                e.preventDefault();
                                state.onClose();
                                state.onOpenTemplateSettings?.();
                            }}
                            className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                        >
                            <Settings2 className="size-3" />
                            Manage templates
                        </button>
                    </div>
                )}
            </div>
        );
    }

    return (
        <div
            className="flex flex-col overflow-hidden rounded-xl border border-border/90 bg-popover text-popover-foreground shadow-[var(--shadow-popover)]"
            role="dialog"
            aria-label="Slash commands"
        >
            <div className="border-b border-border/70 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
                Insert block {state.query ? `· /${state.query}` : ''}
            </div>
            <div ref={listRef} role="listbox" className="max-h-72 overflow-y-auto p-1.5">
                {state.items.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-muted-foreground">
                        No matching commands for “/{state.query}”.
                    </div>
                ) : (
                    state.items.map((item, idx) => {
                        const Icon = ACTION_ICONS[item.id];
                        const selected = idx === state.selectedIndex;
                        return (
                            <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                    state.onSelectCommand(item);
                                }}
                                className={cn(
                                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors',
                                    selected
                                        ? 'bg-accent text-accent-foreground ring-1 ring-border/70'
                                        : 'hover:bg-accent/55',
                                )}
                            >
                                <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-border/70 bg-surface-subtle text-muted-foreground">
                                    <Icon className="size-3.5" />
                                </span>
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5 font-medium">
                                        <span>{item.title}</span>
                                        <code className="rounded bg-surface-subtle px-1 py-0.5 text-[10px] text-muted-foreground">
                                            {item.command}
                                        </code>
                                    </span>
                                    <span className="block truncate text-[11px] text-muted-foreground">
                                        {item.description}
                                    </span>
                                </span>
                            </button>
                        );
                    })
                )}
            </div>
            <div className="border-t border-border/70 bg-surface-subtle/40 px-3 py-1 text-[10px] text-muted-foreground">
                ↑↓ Navigate · Enter Insert · Esc Dismiss
            </div>
        </div>
    );
}
