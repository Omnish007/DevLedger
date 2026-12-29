import { useEffect, useState, type RefObject } from 'react';
import type { Editor } from '@tiptap/core';
import { ListPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface NoteSelectionTaskMenuProps {
    editor: Editor | null;
    canvasRef: RefObject<HTMLDivElement | null>;
    disabled?: boolean;
    onConvertSelection: (selectedText: string) => void;
}

interface FloatingPosition {
    top: number;
    left: number;
    text: string;
}

/**
 * Floating highlight toolbar offering 1-click Highlight-to-Task conversion for non-empty note selections.
 */
export function NoteSelectionTaskMenu({
    editor,
    canvasRef,
    disabled = false,
    onConvertSelection,
}: NoteSelectionTaskMenuProps) {
    const [position, setPosition] = useState<FloatingPosition | null>(null);

    useEffect(() => {
        if (!editor || editor.isDestroyed || disabled) {
            setPosition(null);
            return;
        }

        let isPointerDown = false;
        let blurTimerId: number | null = null;
        let upRafId: number | null = null;

        const clearTimers = () => {
            if (blurTimerId !== null) {
                window.clearTimeout(blurTimerId);
                blurTimerId = null;
            }
            if (upRafId !== null) {
                window.cancelAnimationFrame(upRafId);
                upRafId = null;
            }
        };

        const updatePosition = () => {
            if (blurTimerId !== null) {
                window.clearTimeout(blurTimerId);
                blurTimerId = null;
            }
            if (editor.isDestroyed || isPointerDown) {
                setPosition(null);
                return;
            }
            const { selection } = editor.state;
            // Never show floating Convert-to-task menu for empty selections, table CellSelections,
            // or atomic NodeSelections (showing it over table cells breaks drag selection).
            if (selection.empty || '$anchorCell' in selection || 'node' in selection) {
                setPosition(null);
                return;
            }
            const $from = editor.state.doc.resolve(selection.from);
            for (let depth = $from.depth; depth >= 0; depth -= 1) {
                if ($from.node(depth).type.name === 'secretBlock') {
                    setPosition(null);
                    return;
                }
            }
            const rawText = editor.state.doc.textBetween(selection.from, selection.to, ' ').trim();
            if (rawText.length < 2) {
                setPosition(null);
                return;
            }
            const canvasRect = canvasRef.current?.getBoundingClientRect();
            if (!canvasRect) {
                setPosition(null);
                return;
            }
            try {
                const startCoords = editor.view.coordsAtPos(selection.from);
                const endCoords = editor.view.coordsAtPos(selection.to);
                const midX = (startCoords.left + endCoords.right) / 2;
                const preferredTop = startCoords.top - canvasRect.top - 42;
                const top =
                    preferredTop >= 8 ? preferredTop : Math.max(8, endCoords.bottom - canvasRect.top + 8);
                const left = Math.max(8, Math.min(canvasRect.width - 156, midX - canvasRect.left - 70));
                setPosition({ top, left, text: rawText });
            } catch {
                setPosition(null);
            }
        };

        const onPointerDown = (event: MouseEvent) => {
            if (event.button !== 0) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-selection-task-menu="true"]')) return;
            isPointerDown = true;
            setPosition(null);
        };

        const onPointerEnd = () => {
            if (!isPointerDown) return;
            isPointerDown = false;
            if (upRafId !== null) window.cancelAnimationFrame(upRafId);
            upRafId = window.requestAnimationFrame(() => {
                upRafId = null;
                updatePosition();
            });
        };

        const handleBlur = () => {
            isPointerDown = false;
            if (blurTimerId !== null) window.clearTimeout(blurTimerId);
            blurTimerId = window.setTimeout(() => {
                blurTimerId = null;
                if (!editor.isDestroyed && !editor.isFocused) {
                    setPosition(null);
                }
            }, 140);
        };

        document.addEventListener('mousedown', onPointerDown, true);
        window.addEventListener('mouseup', onPointerEnd, true);
        window.addEventListener('dragend', onPointerEnd, true);
        window.addEventListener('pointercancel', onPointerEnd, true);
        editor.on('selectionUpdate', updatePosition);
        editor.on('transaction', updatePosition);
        editor.on('blur', handleBlur);
        return () => {
            clearTimers();
            document.removeEventListener('mousedown', onPointerDown, true);
            window.removeEventListener('mouseup', onPointerEnd, true);
            window.removeEventListener('dragend', onPointerEnd, true);
            window.removeEventListener('pointercancel', onPointerEnd, true);
            editor.off('selectionUpdate', updatePosition);
            editor.off('transaction', updatePosition);
            editor.off('blur', handleBlur);
        };
    }, [editor, canvasRef, disabled]);

    if (!position) return null;

    return (
        <div
            data-selection-task-menu="true"
            style={{ top: `${position.top}px`, left: `${position.left}px` }}
            className="pointer-events-auto absolute z-30 rounded-lg border border-border/90 bg-popover p-0.5 shadow-[var(--shadow-popover)]"
        >
            <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1.5 px-2.5 text-xs font-medium"
                onMouseDown={(event) => {
                    event.preventDefault();
                    onConvertSelection(position.text);
                }}
            >
                <ListPlus className="size-3.5 text-primary" />
                Convert to task
            </Button>
        </div>
    );
}
