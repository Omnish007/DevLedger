import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';
import type { Editor } from '@tiptap/react';
import type { TableDragIndicator } from './NoteTableDragPreview';
import { commitColumnWidthsPct, commitRowHeight, readDomColumnPcts } from './note-table-sizing';
import type { ColDivider, RowDivider } from './useNoteTableOverlayState';

interface ColumnDragParams {
    event: ReactMouseEvent<HTMLDivElement>;
    divider: ColDivider;
    editor: Editor;
    tableEl: HTMLTableElement;
    cellEl: HTMLTableCellElement;
    canvas: HTMLDivElement;
    isDraggingRef: RefObject<boolean>;
    clearHideTimer: () => void;
    setDragIndicator: (indicator: TableDragIndicator | null) => void;
    onSettled: () => void;
}

export function startTableColumnResizeDrag({
    event,
    divider,
    editor,
    tableEl,
    cellEl,
    canvas,
    isDraggingRef,
    clearHideTimer,
    setDragIndicator,
    onSettled,
}: ColumnDragParams): () => void {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const totalWidth = Math.max(120, tableEl.getBoundingClientRect().width);
    const startPcts = readDomColumnPcts(tableEl);
    if (divider.colIndex + 1 >= startPcts.length) return () => undefined;
    const headerRow = tableEl.rows[0];
    const canvasRect = canvas.getBoundingClientRect();
    let matchedCell: HTMLTableCellElement | null = null;
    let matchedSpan = 1;
    if (headerRow) {
        let colCursor = 0;
        for (let i = 0; i < headerRow.cells.length; i++) {
            const candidate = headerRow.cells[i]!;
            const span = Math.max(1, candidate.colSpan || 1);
            if (divider.colIndex >= colCursor && divider.colIndex < colCursor + span) {
                matchedCell = candidate;
                matchedSpan = span;
                break;
            }
            colCursor += span;
        }
    }
    const leftHeaderRect = matchedSpan === 1 ? matchedCell?.getBoundingClientRect() : undefined;
    const leftColLeft = leftHeaderRect
        ? leftHeaderRect.left - canvasRect.left
        : divider.left - (startPcts[divider.colIndex]! / 100) * totalWidth;
    const initialLeftCellWidth = Math.round(
        leftHeaderRect?.width ?? (startPcts[divider.colIndex]! / 100) * totalWidth,
    );

    isDraggingRef.current = true;
    clearHideTimer();
    document.body.style.cursor = 'col-resize';
    const pairSum = startPcts[divider.colIndex]! + startPcts[divider.colIndex + 1]!;
    const minPct = Math.max(10, Number(((56 / totalWidth) * 100).toFixed(1)));
    let latestPcts = [...startPcts];
    let listenersActive = true;
    let settledRafId: number | null = null;

    const publishColPreview = (leftPct: number, rightPct: number) => {
        const leftColWidth = Math.round((leftPct / 100) * totalWidth);
        const rightColWidth = Math.round((rightPct / 100) * totalWidth);
        const splitX = leftColLeft + leftColWidth;
        const deltaPx = leftColWidth - initialLeftCellWidth;
        const clamped = leftPct <= minPct + 0.05 || rightPct <= minPct + 0.05;
        setDragIndicator({
            kind: 'col',
            colIndex: divider.colIndex,
            left: splitX,
            startLeft: divider.left,
            leftColLeft,
            leftColWidth,
            rightColWidth,
            leftPct: Math.round(leftPct),
            rightPct: Math.round(rightPct),
            deltaPx,
            clamped,
            label: `${leftColWidth}px (${Math.round(leftPct)}%) ↔ ${rightColWidth}px (${Math.round(rightPct)}%)`,
        });
    };

    publishColPreview(startPcts[divider.colIndex]!, startPcts[divider.colIndex + 1]!);

    let moveRafId: number | null = null;
    let pendingLeftPct = startPcts[divider.colIndex]!;
    let pendingRightPct = startPcts[divider.colIndex + 1]!;

    const onMove = (moveEvent: MouseEvent) => {
        const deltaPct = ((moveEvent.clientX - startX) / totalWidth) * 100;
        const leftPct = Number(
            Math.min(pairSum - minPct, Math.max(minPct, startPcts[divider.colIndex]! + deltaPct)).toFixed(1),
        );
        const rightPct = Number((pairSum - leftPct).toFixed(1));
        latestPcts[divider.colIndex] = leftPct;
        latestPcts[divider.colIndex + 1] = rightPct;
        pendingLeftPct = leftPct;
        pendingRightPct = rightPct;
        if (moveRafId !== null) return;
        // Do not mutate ProseMirror DOM styles mid-drag; coalesce preview renders to display refresh.
        moveRafId = window.requestAnimationFrame(() => {
            moveRafId = null;
            publishColPreview(pendingLeftPct, pendingRightPct);
        });
    };

    const stopListeners = () => {
        if (!listenersActive) return;
        listenersActive = false;
        if (moveRafId !== null) {
            window.cancelAnimationFrame(moveRafId);
            moveRafId = null;
        }
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        isDraggingRef.current = false;
        document.body.style.cursor = '';
        setDragIndicator(null);
    };

    const cleanup = () => {
        stopListeners();
        if (settledRafId !== null) {
            window.cancelAnimationFrame(settledRafId);
            settledRafId = null;
        }
    };

    const onUp = () => {
        stopListeners();
        commitColumnWidthsPct(editor, cellEl, latestPcts);
        settledRafId = window.requestAnimationFrame(() => {
            settledRafId = null;
            onSettled();
        });
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('mouseup', onUp);
    return cleanup;
}

interface RowDragParams {
    event: ReactMouseEvent<HTMLDivElement>;
    divider: RowDivider;
    editor: Editor;
    canvas: HTMLDivElement;
    isDraggingRef: RefObject<boolean>;
    clearHideTimer: () => void;
    setDragIndicator: (indicator: TableDragIndicator | null) => void;
    onSettled: () => void;
}

export function startTableRowResizeDrag({
    event,
    divider,
    editor,
    canvas,
    isDraggingRef,
    clearHideTimer,
    setDragIndicator,
    onSettled,
}: RowDragParams): () => void {
    event.preventDefault();
    event.stopPropagation();
    const canvasRect = canvas.getBoundingClientRect();
    const startY = event.clientY;
    const targetCell = divider.rowEl.cells[0];
    if (!targetCell) return () => undefined;
    // Collapse any expanded active cell in this row so dragging measures and previews the real row height.
    for (let i = 0; i < divider.rowEl.cells.length; i += 1) {
        divider.rowEl.cells[i]!.removeAttribute('data-active-cell');
    }
    const rowRect = divider.rowEl.getBoundingClientRect();
    const rowTop = rowRect.top - canvasRect.top;
    const startHeight = Math.round(rowRect.height);

    // Allow shrinking rows down to a single-line compact height (like Google Sheets); overflowing
    // cell text stays clipped in `.note-cell-clip` and expands automatically when clicked.
    const minContentHeight = 36;

    isDraggingRef.current = true;
    clearHideTimer();
    document.body.style.cursor = 'row-resize';
    let latestHeight = startHeight;
    let listenersActive = true;
    let settledRafId: number | null = null;

    const publishRowPreview = (targetHeight: number) => {
        const actualHeight = Math.max(minContentHeight, targetHeight);
        const clampedToContent = targetHeight < minContentHeight;
        const deltaPx = actualHeight - startHeight;
        setDragIndicator({
            kind: 'row',
            rowIndex: divider.rowIndex,
            rowTop,
            top: rowTop + actualHeight,
            startTop: divider.top,
            actualHeight,
            targetHeight,
            deltaPx,
            clampedToContent,
            label: clampedToContent
                ? `Row ${divider.rowIndex + 1} · ${actualHeight}px (min)`
                : `Row ${divider.rowIndex + 1} · ${actualHeight}px${deltaPx === 0 ? '' : ` (${deltaPx > 0 ? `+${deltaPx}` : deltaPx}px)`}`,
        });
    };

    publishRowPreview(startHeight);

    let moveRafId: number | null = null;

    const onMove = (moveEvent: MouseEvent) => {
        latestHeight = Math.min(480, Math.max(36, Math.round(startHeight + (moveEvent.clientY - startY))));
        if (moveRafId !== null) return;
        moveRafId = window.requestAnimationFrame(() => {
            moveRafId = null;
            publishRowPreview(latestHeight);
        });
    };

    const stopListeners = () => {
        if (!listenersActive) return;
        listenersActive = false;
        if (moveRafId !== null) {
            window.cancelAnimationFrame(moveRafId);
            moveRafId = null;
        }
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        isDraggingRef.current = false;
        document.body.style.cursor = '';
        setDragIndicator(null);
    };

    const cleanup = () => {
        stopListeners();
        if (settledRafId !== null) {
            window.cancelAnimationFrame(settledRafId);
            settledRafId = null;
        }
    };

    const onUp = () => {
        stopListeners();
        commitRowHeight(editor, targetCell, Math.max(minContentHeight, latestHeight));
        settledRafId = window.requestAnimationFrame(() => {
            settledRafId = null;
            onSettled();
        });
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    window.addEventListener('mouseup', onUp);
    return cleanup;
}
