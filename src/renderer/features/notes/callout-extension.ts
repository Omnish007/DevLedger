import { mergeAttributes, Node, type JSONContent } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { CalloutNodeView } from './CalloutNodeView';

export type CalloutVariant = 'info' | 'tip' | 'warning' | 'danger';

const CALLOUT_VARIANT_SET = new Set<CalloutVariant>(['info', 'tip', 'warning', 'danger']);

const ALERT_TAG_TO_VARIANT: Record<string, CalloutVariant> = {
    NOTE: 'info',
    INFO: 'info',
    TIP: 'tip',
    WARNING: 'warning',
    CAUTION: 'danger',
    DANGER: 'danger',
};

const VARIANT_TO_ALERT_TAG: Record<CalloutVariant, string> = {
    info: 'NOTE',
    tip: 'TIP',
    warning: 'WARNING',
    danger: 'CAUTION',
};

const CALLOUT_BLOCK_RE =
    /^>[ \t]*\[!(NOTE|INFO|TIP|WARNING|CAUTION|DANGER)\][ \t]*(?:\r?\n(?:>[ \t]?[^\r\n]*))*/i;

/**
 * Normalizes an arbitrary string to one of the supported callout variants.
 */
export function normalizeCalloutVariant(value: unknown): CalloutVariant {
    if (typeof value === 'string') {
        const lower = value.trim().toLowerCase() as CalloutVariant;
        if (CALLOUT_VARIANT_SET.has(lower)) return lower;
    }
    return 'info';
}

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        callout: {
            /**
             * Wraps selection in a callout block or updates active callout variant.
             */
            setCallout: (attrs?: { variant?: CalloutVariant }) => ReturnType;
            /**
             * Toggles a callout block around the current selection.
             */
            toggleCallout: (attrs?: { variant?: CalloutVariant }) => ReturnType;
            /**
             * Unwraps an active callout block back into plain blocks.
             */
            unsetCallout: () => ReturnType;
        };
    }
}

/**
 * Custom TipTap block node for DevLedger technical callout banners
 * with full GitHub alert Markdown (`> [!NOTE]`) round-tripping.
 */
export const CalloutExtension = Node.create({
    name: 'callout',
    priority: 200,
    group: 'block',
    content: 'block+',
    defining: true,

    addAttributes() {
        return {
            variant: {
                default: 'info' as CalloutVariant,
                parseHTML: (element: HTMLElement) =>
                    normalizeCalloutVariant(element.getAttribute('data-variant')),
                renderHTML: (attributes: Record<string, unknown>) => ({
                    'data-variant': normalizeCalloutVariant(attributes['variant']),
                }),
            },
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-type="callout"]' }, { tag: 'aside[data-type="callout"]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes({ 'data-type': 'callout' }, HTMLAttributes), 0];
    },

    addNodeView() {
        return ReactNodeViewRenderer(CalloutNodeView);
    },

    markdownTokenName: 'calloutBlock',
    markdownTokenizer: {
        name: 'calloutBlock',
        level: 'block',
        start: (src) => src.indexOf('>'),
        tokenize(src, _tokens, lexer) {
            const match = CALLOUT_BLOCK_RE.exec(src);
            if (!match) return undefined;
            const lines = match[0].split(/\r?\n/);
            const tag = (match[1] ?? 'NOTE').toUpperCase();
            const variant = ALERT_TAG_TO_VARIANT[tag] ?? 'info';
            const innerLines = lines.slice(1).map((line) => line.replace(/^>[ \t]?/, ''));
            const innerMarkdown = innerLines.join('\n').trimEnd();
            return {
                type: 'calloutBlock',
                raw: match[0],
                variant,
                tokens: innerMarkdown ? lexer.blockTokens(innerMarkdown) : [],
            };
        },
    },

    parseMarkdown(token, helpers) {
        const fields = token as unknown as {
            variant?: unknown;
            tokens?: Parameters<typeof helpers.parseChildren>[0];
        };
        const children = fields.tokens?.length
            ? helpers.parseChildren(fields.tokens)
            : [helpers.createNode('paragraph')];
        return helpers.createNode('callout', { variant: normalizeCalloutVariant(fields.variant) }, children);
    },

    renderMarkdown(node, helpers) {
        const variant = normalizeCalloutVariant(node.attrs?.['variant']);
        const tag = VARIANT_TO_ALERT_TAG[variant];
        const header = `> [!${tag}]`;
        const children: JSONContent[] = node.content ?? [];
        if (!children.length) return `${header}\n> `;
        const bodyLines: string[] = [];
        children.forEach((child, index) => {
            if (index > 0) bodyLines.push('>');
            const rendered = helpers.renderChildren([child]);
            for (const line of rendered.split('\n')) {
                bodyLines.push(line.trim() === '' ? '>' : `> ${line}`);
            }
        });
        return [header, ...bodyLines].join('\n');
    },

    addCommands() {
        return {
            setCallout:
                (attrs) =>
                ({ commands }) => {
                    const variant = normalizeCalloutVariant(attrs?.variant);
                    if (this.editor.isActive(this.name)) {
                        return commands.updateAttributes(this.name, { variant });
                    }
                    return commands.wrapIn(this.name, { variant });
                },
            toggleCallout:
                (attrs) =>
                ({ commands }) => {
                    const variant = normalizeCalloutVariant(attrs?.variant);
                    return commands.toggleWrap(this.name, { variant });
                },
            unsetCallout:
                () =>
                ({ commands }) =>
                    commands.lift(this.name),
        };
    },

    addKeyboardShortcuts() {
        return {
            Backspace: () => {
                const { state } = this.editor;
                const { selection } = state;
                if (!selection.empty) return false;
                const { $from } = selection;
                if ($from.parentOffset !== 0 || $from.depth < 2) return false;
                const parent = $from.node($from.depth - 1);
                if (parent.type !== this.type) return false;
                if (parent.childCount === 1 && $from.parent.textContent === '') {
                    return this.editor.commands.lift(this.name);
                }
                return false;
            },
        };
    },
});
