import { useEffect, useRef } from 'react';

export interface GlobalShortcutBinding {
    id: string;
    match: (event: KeyboardEvent) => boolean;
    allowInEditable?: boolean;
    allowWhenModalOpen?: boolean;
    handler: (event: KeyboardEvent) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return target.isContentEditable || Boolean(target.closest('[contenteditable="true"]'));
}

function isBlockingDialogOpen(): boolean {
    return Boolean(document.querySelector('[role="alertdialog"], [data-slot="alert-dialog-content"]'));
}

function isAnyDialogOpen(): boolean {
    return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'));
}

/**
 * Registers a single window-level keyboard listener for centralized shortcut dispatch,
 * respecting editable inputs, active dialogs, and TipTap / cmdk focus contexts.
 */
export function useGlobalShortcuts(bindings: GlobalShortcutBinding[], enabled = true): void {
    const bindingsRef = useRef(bindings);
    bindingsRef.current = bindings;

    useEffect(() => {
        if (!enabled) return;
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            const editable = isEditableElement(event.target);
            const blockingModal = isBlockingDialogOpen();
            const anyModal = isAnyDialogOpen();

            for (const binding of bindingsRef.current) {
                if (!binding.match(event)) continue;
                if (blockingModal) return;
                if (anyModal && !binding.allowWhenModalOpen) continue;
                if (editable && !binding.allowInEditable) continue;
                binding.handler(event);
                return;
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [enabled]);
}
