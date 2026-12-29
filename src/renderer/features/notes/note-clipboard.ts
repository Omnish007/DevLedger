import type { Editor, JSONContent } from '@tiptap/core';
import { sanitizeNoteMarkdownForClipboard, SECRET_BLOCK_PLACEHOLDER } from '@domain/note-content-policy';

export type ClipboardSliceLike = {
    openStart: number;
    openEnd: number;
    content: {
        size: number;
        childCount: number;
        firstChild: { type: { name: string }; isInline?: boolean; textContent: string } | null;
        toJSON: () => unknown;
        textBetween: (
            from: number,
            to: number,
            blockSeparator?: string,
            leafText?: (node: { type: { name: string }; attrs: Record<string, unknown> }) => string,
        ) => string;
    };
};

function normalizeFragmentForMarkdown(slice: ClipboardSliceLike): JSONContent[] | null {
    const raw = slice.content.toJSON();
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const nodes = raw as JSONContent[];
    const types = nodes.map((n) => n.type);

    if (types.every((t) => t === 'tableRow')) {
        return [{ type: 'table', content: nodes }];
    }
    if (types.every((t) => t === 'tableCell' || t === 'tableHeader')) {
        return [{ type: 'table', content: [{ type: 'tableRow', content: nodes }] }];
    }
    if (types.every((t) => t === 'taskItem')) {
        return [{ type: 'taskList', content: nodes }];
    }
    if (types.every((t) => t === 'listItem')) {
        return [{ type: 'bulletList', content: nodes }];
    }
    if (slice.content.firstChild?.isInline) {
        return [{ type: 'paragraph', content: nodes }];
    }
    return nodes;
}

function serializePlainFallback(slice: ClipboardSliceLike): string {
    return slice.content.textBetween(0, slice.content.size, '\n\n', (node) => {
        if (node.type.name === 'secretBlock') return SECRET_BLOCK_PLACEHOLDER;
        if (node.type.name === 'mention') return `@${String(node.attrs['label'] ?? node.attrs['id'] ?? '')}`;
        if (node.type.name === 'smartDate') return String(node.attrs['source'] ?? node.attrs['date'] ?? '');
        if (node.type.name === 'hardBreak') return '\n';
        return '';
    });
}

/**
 * Serializes a copied ProseMirror slice into clean, chat-friendly GFM Markdown for `text/plain`
 * while leaving ProseMirror's semantic `text/html` intact for rich-text apps and internal paste.
 */
export function serializeSliceToChatMarkdown(editor: Editor, slice: ClipboardSliceLike): string {
    if (slice.content.size === 0) return '';

    // Copying a snippet from inside a single code block should paste raw code without adding ``` fences.
    if (
        slice.openStart > 0 &&
        slice.openEnd > 0 &&
        slice.content.childCount === 1 &&
        slice.content.firstChild?.type.name === 'codeBlock'
    ) {
        return slice.content.firstChild.textContent;
    }

    const markdownManager = (editor as Editor & { markdown?: { serialize: (doc: JSONContent) => string } })
        .markdown;
    if (markdownManager && typeof markdownManager.serialize === 'function') {
        const content = normalizeFragmentForMarkdown(slice);
        if (content) {
            try {
                const raw = markdownManager.serialize({ type: 'doc', content });
                const cleaned = sanitizeNoteMarkdownForClipboard(raw);
                if (cleaned) return cleaned;
            } catch {
                /* Fall back to safe plain-text serialization below. */
            }
        }
    }

    return sanitizeNoteMarkdownForClipboard(serializePlainFallback(slice));
}
