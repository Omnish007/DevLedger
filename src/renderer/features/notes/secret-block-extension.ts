import type { Editor } from '@tiptap/core';
import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import type { SecretBlockKind, SecretBlockSummary } from '@shared/contracts';
import { SECRET_BLOCK_PLACEHOLDER } from '@domain/note-content-policy';
import { SecretBlockView } from './SecretBlockView';

const VALID_KINDS = new Set<SecretBlockKind>([
    'env',
    'ssh',
    'token',
    'credentials',
    'database',
    'deployment',
    'generic',
]);

export function normalizeSecretBlockKind(value: unknown): SecretBlockKind {
    if (typeof value === 'string') {
        const lower = value.trim().toLowerCase() as SecretBlockKind;
        if (VALID_KINDS.has(lower)) return lower;
    }
    return 'generic';
}

const SECRET_MD_LINK_RE = /^\[Encrypted Secret Block[^\]]*\]\(devledger-secret:([a-z-]+):([a-zA-Z0-9-]+)\)/i;

declare module '@tiptap/core' {
    interface Commands<ReturnType> {
        secretBlock: {
            insertSecretBlock: (attrs: {
                secretId: string;
                label: string;
                kind: SecretBlockKind;
            }) => ReturnType;
        };
    }
}

/**
 * Custom atomic TipTap block storing ONLY opaque Vault secret metadata in note HTML.
 * Ciphertext and plaintext never enter notes.content, FTS5, semantic vectors, or default exports.
 */
export const SecretBlockExtension = Node.create({
    name: 'secretBlock',
    priority: 220,
    group: 'block',
    atom: true,
    selectable: true,
    defining: true,

    addAttributes() {
        return {
            secretId: {
                default: '',
                parseHTML: (el: HTMLElement) => el.getAttribute('data-secret-id') ?? '',
                renderHTML: (attrs: Record<string, unknown>) => ({
                    'data-secret-id': String(attrs['secretId'] ?? ''),
                }),
            },
            label: {
                default: 'Encrypted Secret',
                parseHTML: (el: HTMLElement) => el.getAttribute('data-label') ?? 'Encrypted Secret',
                renderHTML: (attrs: Record<string, unknown>) => ({
                    'data-label': String(attrs['label'] ?? 'Encrypted Secret'),
                }),
            },
            kind: {
                default: 'generic' as SecretBlockKind,
                parseHTML: (el: HTMLElement) => normalizeSecretBlockKind(el.getAttribute('data-kind')),
                renderHTML: (attrs: Record<string, unknown>) => ({
                    'data-kind': normalizeSecretBlockKind(attrs['kind']),
                }),
            },
        };
    },

    parseHTML() {
        return [{ tag: 'div[data-type="secret-block"]' }];
    },

    renderHTML({ HTMLAttributes }) {
        return ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'secret-block' })];
    },

    addNodeView() {
        return ReactNodeViewRenderer(SecretBlockView);
    },

    markdownTokenName: 'secretBlockToken',
    markdownTokenizer: {
        name: 'secretBlockToken',
        level: 'block',
        start: (src) => src.indexOf('[Encrypted Secret Block'),
        tokenize(src) {
            const match = SECRET_MD_LINK_RE.exec(src);
            if (!match) return undefined;
            return {
                type: 'secretBlockToken',
                raw: match[0],
                kind: normalizeSecretBlockKind(match[1]),
                secretId: match[2] ?? '',
            };
        },
    },

    parseMarkdown(token, helpers) {
        const fields = token as unknown as { kind?: unknown; secretId?: unknown };
        return helpers.createNode('secretBlock', {
            secretId: typeof fields.secretId === 'string' ? fields.secretId : '',
            kind: normalizeSecretBlockKind(fields.kind),
            label: 'Encrypted Secret',
        });
    },

    renderMarkdown(node) {
        const kind = normalizeSecretBlockKind(node.attrs?.['kind']);
        const secretId = typeof node.attrs?.['secretId'] === 'string' ? node.attrs['secretId'] : '';
        return secretId
            ? `[${SECRET_BLOCK_PLACEHOLDER.slice(1, -1)}](devledger-secret:${kind}:${secretId})`
            : SECRET_BLOCK_PLACEHOLDER;
    },

    addCommands() {
        return {
            insertSecretBlock:
                (attrs) =>
                ({ commands }) =>
                    commands.insertContent({
                        type: this.name,
                        attrs: {
                            secretId: attrs.secretId,
                            label: attrs.label,
                            kind: normalizeSecretBlockKind(attrs.kind),
                        },
                    }),
        };
    },
});

/**
 * Updates cached label and category metadata on matching secretBlock nodes in the active editor.
 */
export function syncSecretBlockNodeAttrs(editor: Editor | null, summary: SecretBlockSummary): void {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr;
    let changed = false;
    editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'secretBlock' && node.attrs['secretId'] === summary.id) {
            tr.setNodeMarkup(pos, undefined, {
                ...node.attrs,
                label: summary.label,
                kind: normalizeSecretBlockKind(summary.kind),
            });
            changed = true;
        }
        return true;
    });
    if (changed) {
        editor.view.dispatch(tr);
    }
}

export function noteContainsSecretBlock(content: string): boolean {
    return content.includes('data-type="secret-block"') || content.includes("data-type='secret-block'");
}
