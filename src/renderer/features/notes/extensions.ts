import Mention from '@tiptap/extension-mention';
import { Node, mergeAttributes } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { TableCell } from '@tiptap/extension-table/cell';
import { TableHeader } from '@tiptap/extension-table/header';
import { TableRow } from '@tiptap/extension-table/row';
import type { ContactRecord, EntityType } from '@shared/contracts';
import { parseEntityMentionMarkdownLink, serializeEntityMentionMarkdown } from '@domain/entity-mentions';
import {
    parseSmartDateMarkdownLink,
    serializeSmartDateMarkdown,
    type SmartDateReference,
} from '@domain/smart-date-markdown';
import {
    buildAtSuggestions,
    createAtSuggestionRenderer,
    type AtSuggestionEntityMatch,
    type AtSuggestionItem,
} from './mention-suggestions';
import { CalloutExtension } from './callout-extension';
import { DevLedgerCodeBlock } from './code-block-extension';
import { createTableCellNodeView } from './note-table-cell-view';
import { SecretBlockExtension } from './secret-block-extension';
import { createSlashCommandsExtension, type SlashCommandsExtensionOptions } from './slash-commands';
import { TaskItemNodeView, type DevLedgerTaskItemOptions } from './TaskItemNodeView';
import { SmartDateChipView, type SmartDateNodeOptions } from './SmartDateChipView';
import {
    attachSyncedReminderId,
    computeReminderDueIso,
    createReminderSyncToken,
    extractReminderContextText,
    isPendingReminderSyncClaimed,
    registerPendingReminderSync,
    schedulePendingDatePicker,
} from './smart-date-ui-helpers';

export interface CreateNoteExtensionsExtraOptions {
    searchEntities?: ((query: string, projectId: string) => Promise<AtSuggestionEntityMatch[]>) | undefined;
    slashOptions?: SlashCommandsExtensionOptions | undefined;
    taskItemOptions?: DevLedgerTaskItemOptions | undefined;
}

export function createNoteExtensions(
    searchContacts: (query: string, projectId: string) => Promise<ContactRecord[]>,
    getProjectId: () => string,
    dateOptions: SmartDateNodeOptions = {},
    extraOptions: CreateNoteExtensionsExtraOptions = {},
) {
    const smartDate = Node.create<SmartDateNodeOptions>({
        name: 'smartDate',
        group: 'inline',
        inline: true,
        atom: true,
        addOptions() {
            return {
                getNoteId: dateOptions.getNoteId,
                onReminderSync: dateOptions.onReminderSync,
                onReminderError: dateOptions.onReminderError,
            };
        },
        addAttributes() {
            return {
                date: {
                    default: null,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-date'),
                },
                time: {
                    default: null,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-time') || null,
                },
                isoUtc: {
                    default: null,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-utc') || null,
                },
                timezone: {
                    default: '',
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-timezone') || '',
                },
                source: { default: '', parseHTML: (element: HTMLElement) => element.textContent || '' },
                endDate: {
                    default: null,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-end-date') || null,
                },
                format: {
                    default: 'relative',
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-format') || 'relative',
                },
                isReminder: {
                    default: false,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-reminder') === '1',
                },
                reminderId: {
                    default: null,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-reminder-id') || null,
                },
                syncToken: {
                    default: null,
                    parseHTML: () => null,
                    renderHTML: () => ({}),
                },
            };
        },
        parseHTML() {
            return [{ tag: 'span[data-type="smart-date"]' }, { tag: 'button[data-type="smart-date"]' }];
        },
        renderHTML({ node, HTMLAttributes }) {
            const reference: SmartDateReference = {
                date: String(node.attrs['date'] ?? ''),
                time: node.attrs['time'] ? String(node.attrs['time']) : null,
                isoUtc: node.attrs['isoUtc'] ? String(node.attrs['isoUtc']) : null,
                timezone: String(node.attrs['timezone'] ?? ''),
                source: String(node.attrs['source'] ?? ''),
                endDate: node.attrs['endDate'] ? String(node.attrs['endDate']) : null,
                format: (node.attrs['format'] as SmartDateReference['format']) ?? 'relative',
                isReminder: Boolean(node.attrs['isReminder']),
                reminderId: node.attrs['reminderId'] ? String(node.attrs['reminderId']) : null,
            };
            return [
                'span',
                mergeAttributes(HTMLAttributes, {
                    'data-type': 'smart-date',
                    'data-date': reference.date,
                    'data-time': reference.time ?? '',
                    'data-utc': reference.isoUtc ?? '',
                    'data-timezone': reference.timezone,
                    'data-end-date': reference.endDate ?? '',
                    'data-format': reference.format ?? 'relative',
                    'data-reminder': reference.isReminder ? '1' : '0',
                    'data-reminder-id': reference.reminderId ?? '',
                    class: `smart-date-reference${reference.isReminder ? ' is-reminder' : ''}`,
                }),
                reference.source || reference.date,
            ];
        },
        addNodeView() {
            return ReactNodeViewRenderer(SmartDateChipView, { as: 'span' });
        },
        markdownTokenName: 'smartDateLink',
        markdownTokenizer: {
            name: 'smartDateLink',
            level: 'inline',
            start: (src) => src.indexOf('['),
            tokenize(src) {
                const match = /^\[((?:\\.|[^\]\r\n])+)\]\(((?:devledger|northstar)-date:[^)\r\n]+)\)/.exec(
                    src,
                );
                if (!match) return undefined;
                return {
                    type: 'smartDateLink',
                    raw: match[0],
                    text: match[1]!.replace(/\\([\\\]])/g, '$1'),
                    href: match[2]!,
                };
            },
        },
        parseMarkdown(token) {
            const fields = token as unknown as Record<string, unknown>;
            const reference = parseSmartDateMarkdownLink(
                typeof fields['href'] === 'string' ? fields['href'] : '',
                typeof fields['text'] === 'string' ? fields['text'] : '',
            );
            return reference ? { type: 'smartDate', attrs: reference } : [];
        },
        renderMarkdown({ attrs }) {
            const resolved = attrs ?? {};
            return serializeSmartDateMarkdown({
                date: String(resolved['date'] ?? ''),
                time: resolved['time'] ? String(resolved['time']) : null,
                isoUtc: resolved['isoUtc'] ? String(resolved['isoUtc']) : null,
                timezone: String(resolved['timezone'] ?? ''),
                source: String(resolved['source'] ?? ''),
                endDate: resolved['endDate'] ? String(resolved['endDate']) : null,
                format: (resolved['format'] as SmartDateReference['format']) ?? 'relative',
                isReminder: Boolean(resolved['isReminder']),
                reminderId: resolved['reminderId'] ? String(resolved['reminderId']) : null,
            });
        },
    });

    const mention = Mention.extend({
        addAttributes() {
            return {
                ...this.parent?.(),
                entityType: {
                    default: 'contact' as EntityType,
                    parseHTML: (element: HTMLElement) =>
                        (element.getAttribute('data-entity-type') as EntityType) || 'contact',
                    renderHTML: (attributes: Record<string, unknown>) => ({
                        'data-entity-type': String(attributes['entityType'] ?? 'contact'),
                    }),
                },
                id: {
                    default: null,
                    parseHTML: (element: HTMLElement) =>
                        element.getAttribute('data-id') ?? element.getAttribute('data-contact-id'),
                    renderHTML: (attributes: Record<string, unknown>) =>
                        attributes['id'] ? { 'data-id': String(attributes['id']) } : {},
                },
                label: {
                    default: null,
                    parseHTML: (element: HTMLElement) => {
                        const explicit = element.getAttribute('data-label');
                        if (explicit) return explicit;
                        const text = element.textContent?.trim() ?? '';
                        return text.replace(/^@/, '') || null;
                    },
                    renderHTML: (attributes: Record<string, unknown>) =>
                        attributes['label'] ? { 'data-label': String(attributes['label']) } : {},
                },
            };
        },
        parseHTML() {
            return [
                { tag: 'a[data-type="mention"][data-id]', priority: 70 },
                { tag: 'a[data-type="mention"][data-contact-id]', priority: 60 },
                { tag: 'span[data-type="mention"]' },
            ];
        },
        markdownTokenName: 'entityMentionLink',
        markdownTokenizer: {
            name: 'entityMentionLink',
            level: 'inline',
            start: (src) => src.indexOf('[@'),
            tokenize(src) {
                const match =
                    /^\[@((?:\\.|[^\]\r\n])+)\]\(((?:(?:devledger|northstar)-contact:|devledger-ref:)[^)\r\n]+)\)/.exec(
                        src,
                    );
                if (!match) return undefined;
                return {
                    type: 'entityMentionLink',
                    raw: match[0],
                    text: `@${match[1]!.replace(/\\([\\\]])/g, '$1')}`,
                    href: match[2]!,
                };
            },
        },
        parseMarkdown(token) {
            const fields = token as unknown as Record<string, unknown>;
            const ref = parseEntityMentionMarkdownLink(
                typeof fields['href'] === 'string' ? fields['href'] : '',
                typeof fields['text'] === 'string' ? fields['text'] : '',
            );
            return ref ? { type: 'mention', attrs: ref } : [];
        },
        renderMarkdown({ attrs }) {
            const resolved = attrs ?? {};
            return serializeEntityMentionMarkdown({
                entityType: (resolved['entityType'] as EntityType) || 'contact',
                id: String(resolved['id'] ?? ''),
                label: String(resolved['label'] ?? resolved['id'] ?? 'record'),
            });
        },
    }).configure({
        HTMLAttributes: { class: 'note-contact-mention' },
        deleteTriggerWithBackspace: true,
        renderText: ({ node }) => `@${String(node.attrs['label'] ?? node.attrs['id'])}`,
        renderHTML({ node, options }) {
            const entityType = (node.attrs['entityType'] as EntityType) || 'contact';
            const entityId = String(node.attrs['id'] ?? '');
            const label = String(node.attrs['label'] ?? entityId);
            const isContact = entityType === 'contact';
            return [
                'a',
                {
                    ...options.HTMLAttributes,
                    class: isContact ? 'note-contact-mention' : 'note-entity-mention',
                    href: isContact ? '#devledger-contact' : `#devledger-${entityType}`,
                    'data-type': 'mention',
                    'data-entity-type': entityType,
                    'data-id': entityId,
                    'data-label': label,
                    ...(isContact ? { 'data-contact-id': entityId } : {}),
                    contenteditable: 'false',
                },
                `@${label}`,
            ];
        },
        suggestion: {
            char: '@',
            minQueryLength: 0,
            allowSpaces: true,
            debounce: 0,
            allowedPrefixes: [' ', '\n', '(', '['],
            command: ({ editor, range, props }) => {
                const item = props as unknown as AtSuggestionItem;
                if (item.kind === 'date') {
                    if (item.openPicker) schedulePendingDatePicker(item.attrs);
                    const originNoteId = dateOptions.getNoteId?.() ?? null;
                    const syncToken =
                        item.attrs.isReminder && dateOptions.onReminderSync
                            ? createReminderSyncToken()
                            : null;
                    const insertedAttrs = syncToken ? { ...item.attrs, syncToken } : item.attrs;
                    editor
                        .chain()
                        .focus()
                        .insertContentAt(range, [
                            { type: 'smartDate', attrs: insertedAttrs },
                            { type: 'text', text: ' ' },
                        ])
                        .run();
                    if (item.attrs.isReminder && dateOptions.onReminderSync) {
                        const dueIso =
                            item.attrs.isoUtc ?? computeReminderDueIso(item.attrs.date, item.attrs.time);
                        const contextText = extractReminderContextText(editor, range.from);
                        const syncPromise = dateOptions.onReminderSync(item.attrs, dueIso, contextText);
                        if (syncToken) registerPendingReminderSync(syncToken, syncPromise);
                        void syncPromise
                            .then((id) => {
                                if (dateOptions.getNoteId && dateOptions.getNoteId() !== originNoteId) return;
                                if (syncToken && isPendingReminderSyncClaimed(syncToken)) return;
                                attachSyncedReminderId(
                                    editor,
                                    item.attrs.date,
                                    id,
                                    item.attrs.time,
                                    syncToken,
                                );
                            })
                            .catch((caught) => dateOptions.onReminderError?.(caught));
                    }
                    return;
                }
                if (item.kind === 'entity') {
                    editor
                        .chain()
                        .focus()
                        .insertContentAt(range, [
                            {
                                type: 'mention',
                                attrs: {
                                    entityType: item.entityType,
                                    id: item.id,
                                    label: item.label,
                                },
                            },
                            { type: 'text', text: ' ' },
                        ])
                        .run();
                    return;
                }
                editor
                    .chain()
                    .focus()
                    .insertContentAt(range, [
                        { type: 'mention', attrs: { entityType: 'contact', id: item.id, label: item.label } },
                        { type: 'text', text: ' ' },
                    ])
                    .run();
            },
            items: ({ query }: { query: string }) =>
                buildAtSuggestions(
                    query,
                    searchContacts,
                    getProjectId(),
                    new Date(),
                    extraOptions.searchEntities,
                ),
            render: createAtSuggestionRenderer,
        },
    });

    const colWidthPctAttr = {
        default: null as number | null,
        parseHTML: (element: HTMLElement) => {
            const raw = element.getAttribute('data-col-width') ?? element.style.width;
            if (!raw || (raw === element.style.width && !raw.includes('%'))) return null;
            const parsed = Number.parseFloat(raw);
            return Number.isFinite(parsed) && parsed > 5 && parsed < 96 ? Number(parsed.toFixed(1)) : null;
        },
        renderHTML: (attributes: Record<string, unknown>) => {
            const pct = Number(attributes['colWidthPct']);
            if (!Number.isFinite(pct) || pct <= 5 || pct >= 96) return {};
            return { 'data-col-width': String(pct), style: `width: ${pct}%` };
        },
    };

    const customTableCell = TableCell.extend({
        addAttributes() {
            return { ...this.parent?.(), colWidthPct: colWidthPctAttr };
        },
        addNodeView() {
            return createTableCellNodeView('td');
        },
    });

    const customTableHeader = TableHeader.extend({
        addAttributes() {
            return { ...this.parent?.(), colWidthPct: colWidthPctAttr };
        },
        addNodeView() {
            return createTableCellNodeView('th');
        },
    });

    const customTableRow = TableRow.extend({
        addAttributes() {
            return {
                ...this.parent?.(),
                rowHeight: {
                    default: null as number | null,
                    parseHTML: (element: HTMLElement) => {
                        const raw = element.getAttribute('data-row-height') ?? element.style.height;
                        if (!raw) return null;
                        const parsed = Number.parseInt(raw, 10);
                        return Number.isFinite(parsed) && parsed >= 32 && parsed <= 480 ? parsed : null;
                    },
                    renderHTML: (attributes: Record<string, unknown>) => {
                        const height = Number(attributes['rowHeight']);
                        if (!Number.isFinite(height) || height < 32 || height > 480) return {};
                        const rounded = Math.round(height);
                        return {
                            'data-row-height': String(rounded),
                            style: `height: ${rounded}px; --note-row-h: ${rounded}px`,
                        };
                    },
                },
            };
        },
    });

    const devLedgerTaskItem = TaskItem.configure({
        nested: true,
        HTMLAttributes: { 'data-type': 'taskItem' },
    }).extend({
        addAttributes() {
            return {
                ...this.parent?.(),
                blockId: {
                    default: null,
                    keepOnSplit: false,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-block-id') || null,
                    renderHTML: (attributes: Record<string, unknown>) =>
                        attributes['blockId'] ? { 'data-block-id': String(attributes['blockId']) } : {},
                },
                linkedTaskId: {
                    default: null,
                    keepOnSplit: false,
                    parseHTML: (element: HTMLElement) => element.getAttribute('data-linked-task-id') || null,
                    renderHTML: (attributes: Record<string, unknown>) =>
                        attributes['linkedTaskId']
                            ? { 'data-linked-task-id': String(attributes['linkedTaskId']) }
                            : {},
                },
            };
        },
        addStorage() {
            return {
                onOpenLinkedTask: extraOptions.taskItemOptions?.onOpenLinkedTask,
                onConvertChecklistItem: extraOptions.taskItemOptions?.onConvertChecklistItem,
            };
        },
        addNodeView() {
            return ReactNodeViewRenderer(TaskItemNodeView, {
                as: 'li',
                attrs: ({ node }) => ({
                    'data-type': 'taskItem',
                    'data-checked': String(Boolean(node.attrs['checked'])),
                }),
            });
        },
    });

    return [
        TaskList.configure({ HTMLAttributes: { 'data-type': 'taskList' } }),
        devLedgerTaskItem,
        TableKit.configure({
            table: { resizable: false },
            tableCell: false,
            tableHeader: false,
            tableRow: false,
        }),
        customTableRow,
        customTableCell,
        customTableHeader,
        mention,
        smartDate,
        CalloutExtension,
        DevLedgerCodeBlock,
        SecretBlockExtension,
        createSlashCommandsExtension(extraOptions.slashOptions),
    ];
}
