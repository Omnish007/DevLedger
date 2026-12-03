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

        const updatePosition = () => {
            if (editor.isDestroyed) {
                setPosition(null);
                return;
            }
            const { selection } = editor.state;
            if (selection.empty) {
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
            const startCoords = editor.view.coordsAtPos(selection.from);
            const endCoords = editor.view.coordsAtPos(selection.to);
            const midX = (startCoords.left + endCoords.right) / 2;
            const top = Math.max(8, startCoords.top - canvasRect.top - 38);
            const left = Math.max(8, Math.min(canvasRect.width - 156, midX - canvasRect.left - 70));
            setPosition({ top, left, text: rawText });
        };

        const handleBlur = () => {
            window.setTimeout(() => {
                if (!editor.isDestroyed && !editor.isFocused) {
                    setPosition(null);
                }
            }, 140);
        };

        editor.on('selectionUpdate', updatePosition);
        editor.on('transaction', updatePosition);
        editor.on('blur', handleBlur);
        return () => {
            editor.off('selectionUpdate', updatePosition);
            editor.off('transaction', updatePosition);
            editor.off('blur', handleBlur);
        };
    }, [editor, canvasRef, disabled]);

    if (!position) return null;

    return (
        <div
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
