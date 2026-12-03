import type { Editor } from '@tiptap/core';
import type { ChangeEvent } from 'react';
import { validateMarkdownImport } from '@domain/markdown-import-safety';
import { sanitizeNoteMarkdownForDefaultExport } from '@domain/note-content-policy';
import { friendlyError } from '@/lib/utils';

export async function importMarkdownIntoEditor(
    event: ChangeEvent<HTMLInputElement>,
    editor: Editor | null,
    confirmReplace: () => Promise<boolean>,
    onLoaded: (html: string) => void,
    onError: (msg: string) => void,
): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !editor || editor.isDestroyed) return;
    if (editor.getText().trim() && !(await confirmReplace())) return;
    if (file.size > 2 * 1024 * 1024) {
        onError('Markdown files must be 2 MB or smaller.');
        return;
    }
    try {
        const markdown = await file.text();
        if (editor.isDestroyed) return;
        const validationError = validateMarkdownImport(markdown);
        if (validationError) {
            onError(validationError);
            return;
        }
        editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false });
        onLoaded(editor.getHTML());
        onError('');
    } catch (caught) {
        onError(friendlyError(caught, 'Markdown import failed.'));
    }
}

function downloadMarkdown(markdown: string, title: string, suffix = ''): void {
    const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    const base = (title || 'note').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 60) || 'note';
    a.download = `${base}${suffix}.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportMarkdownFromEditor(
    editor: Editor | null,
    title: string,
    onError: (msg: string) => void,
): void {
    if (!editor) return;
    try {
        const sanitized = sanitizeNoteMarkdownForDefaultExport(editor.getMarkdown());
        downloadMarkdown(sanitized, title);
    } catch (caught) {
        onError(friendlyError(caught, 'Markdown export failed.'));
    }
}

export async function exportUnlockedMarkdownFromEditor(
    editor: Editor | null,
    noteId: string | null,
    title: string,
    confirmExport: () => Promise<boolean>,
    onError: (msg: string) => void,
): Promise<void> {
    if (!editor || !noteId) return;
    if (!(await confirmExport())) return;
    try {
        const raw = editor.getMarkdown();
        const unlocked = await window.devLedger.notes.secrets.renderMarkdown(noteId, raw);
        downloadMarkdown(unlocked, title, '-unlocked');
        onError('');
    } catch (caught) {
        onError(friendlyError(caught, 'Unlocked Markdown export failed.'));
    }
}
