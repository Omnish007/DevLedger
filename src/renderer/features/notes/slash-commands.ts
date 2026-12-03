import { createElement } from 'react';
import { Extension, type Editor, type Range } from '@tiptap/core';
import Suggestion, { SuggestionPluginKey, exitSuggestion } from '@tiptap/suggestion';
import { createRoot, type Root } from 'react-dom/client';
import type { NoteTemplateRecord } from '@shared/contracts';
import { BUILTIN_NOTE_TEMPLATES } from '@domain/note-templates';
import { SlashCommandMenu, type SlashCommandItem, type SlashMenuControllerState } from './SlashCommandMenu';

type SuggestionKeyCtor = new (name: string) => typeof SuggestionPluginKey;
export const SLASH_COMMAND_PLUGIN_KEY = new (SuggestionPluginKey.constructor as SuggestionKeyCtor)(
    'slashCommand',
);

export const DEFAULT_SLASH_COMMANDS: readonly SlashCommandItem[] = [
    {
        id: 'template',
        command: '/template',
        title: 'Template',
        description: 'Insert ADR, RFC, Bug Report, Incident Postmortem, Standup, PR Review, or custom',
        keywords: ['template', 'adr', 'rfc', 'bug', 'incident', 'postmortem', 'standup', 'pr'],
    },
    {
        id: 'callout',
        command: '/callout',
        title: 'Callout',
        description: 'Highlighted info, tip, warning, or danger banner',
        keywords: ['callout', 'alert', 'note', 'warning', 'tip', 'danger', 'banner'],
    },
    {
        id: 'code',
        command: '/code',
        title: 'Code block',
        description: 'Syntax-highlighted snippet with line numbers & copy',
        keywords: ['code', 'snippet', 'pre', 'fenced', 'syntax'],
    },
    {
        id: 'checklist',
        command: '/checklist',
        title: 'Checklist',
        description: 'Interactive to-do checklist items',
        keywords: ['checklist', 'todo', 'task', 'checkbox'],
    },
    {
        id: 'table',
        command: '/table',
        title: 'Table',
        description: '3×3 structured data table with header row',
        keywords: ['table', 'grid', 'columns', 'rows'],
    },
    {
        id: 'mermaid',
        command: '/mermaid',
        title: 'Mermaid diagram',
        description: 'Flowchart, sequence, ER, class, state, or Gantt diagram',
        keywords: ['mermaid', 'diagram', 'flowchart', 'sequence', 'architecture'],
    },
];

const MERMAID_STARTER = [
    'flowchart TD',
    '    A[Client Request] --> B[API Handler]',
    '    B --> C[(SQLite / Storage)]',
].join('\n');

export interface SlashCommandsExtensionOptions {
    onOpenTemplateSettings?: (() => void) | undefined;
    includeSecretCommand?: boolean | undefined;
    onInsertSecretBlock?: ((editor: Editor, range: Range) => void) | undefined;
}

/**
 * Filters available slash commands by case-insensitive prefix or keyword match.
 */
export function filterSlashCommands(query: string, includeSecret = false): SlashCommandItem[] {
    const base: SlashCommandItem[] = includeSecret
        ? [
              ...DEFAULT_SLASH_COMMANDS,
              {
                  id: 'secret',
                  command: '/secret',
                  title: 'Secret block',
                  description: 'Vault-encrypted API key, token, or credential inside this note',
                  keywords: ['secret', 'vault', 'encrypt', 'password', 'token', 'key', 'env'],
              },
          ]
        : [...DEFAULT_SLASH_COMMANDS];

    const needle = query.trim().toLowerCase();
    if (!needle) return base;
    return base.filter((item) => {
        const hay = [item.command, item.title, item.description, ...item.keywords].join(' ').toLowerCase();
        return hay.includes(needle);
    });
}

async function fetchNoteTemplates(): Promise<NoteTemplateRecord[]> {
    if (typeof window !== 'undefined' && window.devLedger?.templates?.list) {
        return await window.devLedger.templates.list();
    }
    return [...BUILTIN_NOTE_TEMPLATES];
}

function clampRange(editor: Editor, range: Range): Range {
    const size = editor.state.doc.content.size;
    const from = Math.max(0, Math.min(range.from, size));
    const to = Math.max(from, Math.min(range.to, size));
    return { from, to };
}

function executeSlashAction(
    editor: Editor,
    range: Range,
    action: SlashCommandItem['id'],
    options: SlashCommandsExtensionOptions,
): void {
    const safeRange = clampRange(editor, range);
    switch (action) {
        case 'callout':
            editor.chain().focus().deleteRange(safeRange).setCallout({ variant: 'info' }).run();
            return;
        case 'code':
            editor.chain().focus().deleteRange(safeRange).setCodeBlock().run();
            return;
        case 'checklist':
            editor.chain().focus().deleteRange(safeRange).toggleTaskList().run();
            return;
        case 'table':
            editor
                .chain()
                .focus()
                .deleteRange(safeRange)
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run();
            return;
        case 'mermaid':
            editor
                .chain()
                .focus()
                .deleteRange(safeRange)
                .insertContent({
                    type: 'codeBlock',
                    attrs: { language: 'mermaid' },
                    content: [{ type: 'text', text: MERMAID_STARTER }],
                })
                .run();
            return;
        case 'secret':
            options.onInsertSecretBlock?.(editor, safeRange);
            return;
        case 'template':
            return;
    }
}

function insertTemplateMarkdown(editor: Editor, range: Range, template: NoteTemplateRecord): void {
    const safeRange = clampRange(editor, range);
    editor
        .chain()
        .focus()
        .deleteRange(safeRange)
        .insertContent(template.contentMarkdown, { contentType: 'markdown' })
        .run();
}

/**
 * Notion-style `/` slash command menu extension for DevLedger's Notes editor.
 */
export function createSlashCommandsExtension(options: SlashCommandsExtensionOptions = {}) {
    return Extension.create({
        name: 'slashCommands',

        addProseMirrorPlugins() {
            return [
                Suggestion({
                    pluginKey: SLASH_COMMAND_PLUGIN_KEY,
                    editor: this.editor,
                    char: '/',
                    allowSpaces: false,
                    allowedPrefixes: [' ', '\n', '\t'],
                    allow: ({ state, range }) => {
                        const $from = state.doc.resolve(range.from);
                        if ($from.parent.type.spec.code) return false;
                        for (let depth = $from.depth; depth >= 0; depth -= 1) {
                            const nodeName = $from.node(depth).type.name;
                            if (nodeName === 'codeBlock' || nodeName === 'secretBlock') {
                                return false;
                            }
                        }
                        if ($from.marks().some((mark) => mark.type.name === 'code')) {
                            return false;
                        }
                        return true;
                    },
                    items: ({ query }) => filterSlashCommands(query, Boolean(options.includeSecretCommand)),
                    command: ({ editor, range, props }) => {
                        const item = props as SlashCommandItem;
                        executeSlashAction(editor, range, item.id, options);
                    },
                    render: () => {
                        let popup: HTMLDivElement | null = null;
                        let root: Root | null = null;
                        let unmountFloat: (() => void) | null = null;
                        let mode: 'commands' | 'templates' = 'commands';
                        let selectedIndex = 0;
                        let latestItems: SlashCommandItem[] = [];
                        let latestRange: Range = { from: 0, to: 0 };
                        let latestQuery = '';
                        let latestEditor: Editor | null = null;

                        const teardownDom = () => {
                            unmountFloat?.();
                            unmountFloat = null;
                            if (root) {
                                root.unmount();
                                root = null;
                            }
                            if (popup) {
                                popup.remove();
                                popup = null;
                            }
                            mode = 'commands';
                        };

                        const closeMenu = () => {
                            if (latestEditor && !latestEditor.isDestroyed) {
                                exitSuggestion(latestEditor.view, SLASH_COMMAND_PLUGIN_KEY);
                                latestEditor.commands.focus();
                            }
                            teardownDom();
                        };

                        const selectCommand = (item: SlashCommandItem) => {
                            if (!latestEditor) return;
                            if (item.id === 'template') {
                                mode = 'templates';
                                renderMenu();
                                return;
                            }
                            const targetRange = latestRange;
                            const editor = latestEditor;
                            exitSuggestion(editor.view, SLASH_COMMAND_PLUGIN_KEY);
                            teardownDom();
                            executeSlashAction(editor, targetRange, item.id, options);
                        };

                        const selectTemplate = (template: NoteTemplateRecord) => {
                            if (!latestEditor) return;
                            const targetRange = latestRange;
                            const editor = latestEditor;
                            exitSuggestion(editor.view, SLASH_COMMAND_PLUGIN_KEY);
                            teardownDom();
                            insertTemplateMarkdown(editor, targetRange, template);
                        };

                        const renderMenu = () => {
                            if (!popup) return;
                            const state: SlashMenuControllerState = {
                                mode,
                                query: latestQuery,
                                items: latestItems,
                                selectedIndex,
                                onSelectCommand: selectCommand,
                                onSelectTemplate: selectTemplate,
                                onBackToCommands: () => {
                                    mode = 'commands';
                                    renderMenu();
                                    latestEditor?.commands.focus();
                                },
                                onClose: closeMenu,
                                onOpenTemplateSettings: options.onOpenTemplateSettings,
                                loadTemplates: fetchNoteTemplates,
                            };
                            if (!root) root = createRoot(popup);
                            root.render(createElement(SlashCommandMenu, { state }));
                        };

                        return {
                            onStart: (props) => {
                                popup = document.createElement('div');
                                popup.className = 'z-50 w-[min(368px,calc(100vw-20px))]';
                                unmountFloat = props.mount(popup);
                                mode = 'commands';
                                selectedIndex = 0;
                                latestItems = props.items as SlashCommandItem[];
                                latestRange = props.range;
                                latestQuery = props.query;
                                latestEditor = props.editor;
                                renderMenu();
                            },
                            onUpdate: (props) => {
                                latestItems = props.items as SlashCommandItem[];
                                latestRange = props.range;
                                latestQuery = props.query;
                                latestEditor = props.editor;
                                if (selectedIndex >= latestItems.length) {
                                    selectedIndex = 0;
                                }
                                renderMenu();
                            },
                            onKeyDown: ({ event }) => {
                                if (mode === 'templates') {
                                    if (event.key === 'Escape') {
                                        closeMenu();
                                        return true;
                                    }
                                    return false;
                                }
                                if (event.key === 'Escape') {
                                    closeMenu();
                                    return true;
                                }
                                if (event.key === 'ArrowDown') {
                                    event.preventDefault();
                                    if (latestItems.length > 0) {
                                        selectedIndex = (selectedIndex + 1) % latestItems.length;
                                        renderMenu();
                                    }
                                    return true;
                                }
                                if (event.key === 'ArrowUp') {
                                    event.preventDefault();
                                    if (latestItems.length > 0) {
                                        selectedIndex =
                                            (selectedIndex - 1 + latestItems.length) % latestItems.length;
                                        renderMenu();
                                    }
                                    return true;
                                }
                                if (event.key === 'Enter') {
                                    const chosen = latestItems[selectedIndex];
                                    if (!chosen) return false;
                                    event.preventDefault();
                                    selectCommand(chosen);
                                    return true;
                                }
                                return false;
                            },
                            onExit: () => {
                                teardownDom();
                            },
                        };
                    },
                }),
            ];
        },
    });
}
