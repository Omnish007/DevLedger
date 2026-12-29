import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { friendlyError } from '@/lib/utils';
import type { NoteSaveState } from './NoteEditorHeader';

interface UseNoteAutosaveOptions {
    selectedIdRef: MutableRefObject<string | null>;
    editorRef: MutableRefObject<Editor | null>;
    contentRef: MutableRefObject<string>;
    isDirtyRef: MutableRefObject<boolean>;
    revisionRef: MutableRefObject<number>;
    saveStateRef: MutableRefObject<NoteSaveState>;
    persistSelectedRef: MutableRefObject<() => Promise<void>>;
    setContent: (html: string) => void;
    setSaveState: (next: NoteSaveState | ((prev: NoteSaveState) => NoteSaveState)) => void;
    setError: (message: string) => void;
}

/**
 * Decouples keystroke-rate TipTap updates from full `NotesPage` re-renders by debouncing
 * both autosave persistence (700 ms) and status-bar HTML extraction (280 ms).
 */
export function useNoteAutosave({
    selectedIdRef,
    editorRef,
    contentRef,
    isDirtyRef,
    revisionRef,
    saveStateRef,
    persistSelectedRef,
    setContent,
    setSaveState,
    setError,
}: UseNoteAutosaveOptions) {
    const autosaveTimerRef = useRef<number | null>(null);
    const statusTimerRef = useRef<number | null>(null);

    const cancelTimers = useCallback(() => {
        if (autosaveTimerRef.current !== null) {
            window.clearTimeout(autosaveTimerRef.current);
            autosaveTimerRef.current = null;
        }
        if (statusTimerRef.current !== null) {
            window.clearTimeout(statusTimerRef.current);
            statusTimerRef.current = null;
        }
    }, []);

    useEffect(() => cancelTimers, [cancelTimers]);

    const scheduleAutosave = useCallback(() => {
        if (!selectedIdRef.current) return;
        const rev = ++revisionRef.current;
        if (autosaveTimerRef.current !== null) window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = window.setTimeout(async () => {
            autosaveTimerRef.current = null;
            if (!isDirtyRef.current || !selectedIdRef.current) return;
            setSaveState('saving');
            try {
                await persistSelectedRef.current();
                if (revisionRef.current === rev) {
                    setSaveState('saved');
                    setError('');
                    isDirtyRef.current = false;
                }
            } catch (caught) {
                if (revisionRef.current === rev) {
                    setSaveState('error');
                    setError(friendlyError(caught, 'Save failed.'));
                }
            }
        }, 700);
    }, [isDirtyRef, persistSelectedRef, revisionRef, selectedIdRef, setError, setSaveState]);

    const handleEditorUpdate = useCallback(
        (instance: Editor) => {
            isDirtyRef.current = true;
            if (saveStateRef.current !== 'idle') setSaveState('idle');
            scheduleAutosave();
            if (statusTimerRef.current !== null) window.clearTimeout(statusTimerRef.current);
            statusTimerRef.current = window.setTimeout(() => {
                statusTimerRef.current = null;
                if (!instance.isDestroyed) {
                    const html = instance.getHTML();
                    contentRef.current = html;
                    setContent(html);
                }
            }, 280);
        },
        [contentRef, isDirtyRef, saveStateRef, scheduleAutosave, setContent, setSaveState],
    );

    const markDirtyNow = useCallback(() => {
        isDirtyRef.current = true;
        const instance = editorRef.current;
        if (instance && !instance.isDestroyed) {
            const html = instance.getHTML();
            contentRef.current = html;
            setContent(html);
        }
        setSaveState((prev) => (prev === 'idle' ? prev : 'idle'));
        scheduleAutosave();
    }, [contentRef, editorRef, isDirtyRef, scheduleAutosave, setContent, setSaveState]);

    return { cancelTimers, scheduleAutosave, handleEditorUpdate, markDirtyNow };
}
