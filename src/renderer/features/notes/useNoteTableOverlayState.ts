import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useEditorState, type Editor } from '@tiptap/react';
import { buildSafeCellPreviewHtml, type TableCellHoverPreviewData } from './NoteTableCellHoverPreview';
import { syncCellOverflowFlag } from './note-table-cell-view';
import type { TableDragIndicator } from './NoteTableDragPreview';

export interface ColDivider {
    colIndex: number;
    left: number;
}

export interface RowDivider {
    rowIndex: number;
    rowEl: HTMLTableRowElement;
    top: number;
    height: number;
}

export interface OverlayMetrics {
    tableLeft: number;
    tableTop: number;
    tableWidth: number;
    tableHeight: number;
    rowTop: number;
    rowHeight: number;
    colLeft: number;
    colWidth: number;
    colIndex: number;
    rowCount: number;
    colCount: number;
    colDividers: ColDivider[];
    rowDividers: RowDivider[];
}

export interface ActiveTableTarget {
    tableEl: HTMLTableElement;
    cellEl: HTMLTableCellElement;
}

interface CellSelectionLike {
    $anchorCell?: { pos: number };
    $headCell?: { pos: number };
    ranges?: readonly unknown[];
}

function isMultiCellSelection(editor: Editor | null): boolean {
    if (!editor || editor.isDestroyed) return false;
    const sel = editor.state.selection as CellSelectionLike;
    return Boolean(sel.$anchorCell && sel.$headCell && sel.$anchorCell.pos !== sel.$headCell.pos);
}

function getSelectedCellCount(editor: Editor | null): number {
    if (!editor || editor.isDestroyed) return 0;
    const sel = editor.state.selection as CellSelectionLike;
    if (!sel.$anchorCell || !sel.$headCell || sel.$anchorCell.pos === sel.$headCell.pos) return 0;
    return Array.isArray(sel.ranges) ? sel.ranges.length : 0;
}

function findSelectionCell(editor: Editor | null): HTMLTableCellElement | null {
    if (!editor || editor.isDestroyed || !editor.isActive('table')) return null;
    try {
        const from = editor.state.selection.from;
        const { node } = editor.view.domAtPos(from);
        const element = node instanceof HTMLElement ? node : node.parentElement;
        const direct = element?.closest<HTMLTableCellElement>('td, th');
        if (direct) return direct;
        // Fallback when selection sits at a cell boundary inside contentDOM wrapper.
        const nextPos = Math.min(editor.state.doc.content.size, from + 1);
        const fallbackNode = editor.view.domAtPos(nextPos).node;
        const fallbackEl = fallbackNode instanceof HTMLElement ? fallbackNode : fallbackNode.parentElement;
        return fallbackEl?.closest<HTMLTableCellElement>('td, th') ?? null;
    } catch {
        return null;
    }
}

function syncActiveCellAttribute(
    canvas: HTMLDivElement | null,
    activeCell: HTMLTableCellElement | null,
): boolean {
    if (!canvas) return false;
    let changed = false;
    const prevCells = canvas.querySelectorAll<HTMLTableCellElement>('[data-active-cell="true"]');
    for (let i = 0; i < prevCells.length; i += 1) {
        const prev = prevCells[i]!;
        if (prev !== activeCell) {
            prev.removeAttribute('data-active-cell');
            const clip = prev.querySelector<HTMLDivElement>(':scope > .note-cell-clip');
            if (clip) {
                clip.scrollTop = 0;
                clip.scrollLeft = 0;
                syncCellOverflowFlag(prev, clip);
            }
            changed = true;
        }
    }
    if (activeCell && activeCell.getAttribute('data-active-cell') !== 'true') {
        activeCell.setAttribute('data-active-cell', 'true');
        changed = true;
    }
    // Also unwind any focus-driven scroll offset left inside inactive clipped cells (e.g. after drag-select).
    const clips = canvas.querySelectorAll<HTMLDivElement>(
        '.prose-editor td:not([data-active-cell="true"]) > .note-cell-clip, .prose-editor th:not([data-active-cell="true"]) > .note-cell-clip',
    );
    for (let i = 0; i < clips.length; i += 1) {
        const clip = clips[i]!;
        if (clip.scrollTop !== 0) clip.scrollTop = 0;
        if (clip.scrollLeft !== 0) clip.scrollLeft = 0;
    }
    return changed;
}

function isPointNearTable(tableEl: HTMLTableElement, clientX: number, clientY: number): boolean {
    const rect = tableEl.getBoundingClientRect();
    return (
        clientX >= rect.left - 34 &&
        clientX <= rect.right + 34 &&
        clientY >= rect.top - 42 &&
        clientY <= rect.bottom + 38
    );
}

export function useNoteTableOverlayState(editor: Editor | null, canvasRef: RefObject<HTMLDivElement | null>) {
    const [activeTarget, setActiveTarget] = useState<ActiveTableTarget | null>(null);
    const [metrics, setMetrics] = useState<OverlayMetrics | null>(null);
    const [colMenuOpen, setColMenuOpen] = useState(false);
    const [rowMenuOpen, setRowMenuOpen] = useState(false);
    const [dragIndicator, setDragIndicator] = useState<TableDragIndicator | null>(null);
    const [hoverPreview, setHoverPreview] = useState<TableCellHoverPreviewData | null>(null);
    const [isPointerSelectingInCell, setIsPointerSelectingInCell] = useState(false);

    const hideTimerRef = useRef<number | null>(null);
    const previewTimerRef = useRef<number | null>(null);
    const hoveredCellRef = useRef<HTMLTableCellElement | null>(null);
    const openMenuRef = useRef(false);
    const isDraggingRef = useRef(false);
    const pointerDownInCellRef = useRef(false);
    const dragCleanupRef = useRef<(() => void) | null>(null);
    openMenuRef.current = colMenuOpen || rowMenuOpen;

    const clearPreview = useCallback(() => {
        if (previewTimerRef.current !== null) {
            window.clearTimeout(previewTimerRef.current);
            previewTimerRef.current = null;
        }
        hoveredCellRef.current = null;
        setHoverPreview(null);
    }, []);

    const closeMenus = useCallback(() => {
        openMenuRef.current = false;
        setColMenuOpen(false);
        setRowMenuOpen(false);
    }, []);

    const registerDragCleanup = useCallback((cleanup: () => void) => {
        dragCleanupRef.current?.();
        dragCleanupRef.current = cleanup;
    }, []);

    useEffect(
        () => () => {
            dragCleanupRef.current?.();
            dragCleanupRef.current = null;
            if (previewTimerRef.current !== null) {
                window.clearTimeout(previewTimerRef.current);
                previewTimerRef.current = null;
            }
        },
        [],
    );

    const selectionState = useEditorState({
        editor,
        selector: ({ editor: instance }) => {
            if (!instance || instance.isDestroyed || !instance.isActive('table')) {
                return {
                    inTable: false,
                    isMultiCell: false,
                    selectedCellCount: 0,
                    canMerge: false,
                    canSplit: false,
                };
            }
            return {
                inTable: true,
                isMultiCell: isMultiCellSelection(instance),
                selectedCellCount: getSelectedCellCount(instance),
                canMerge: Boolean(instance.can().mergeCells()),
                canSplit: Boolean(instance.can().splitCell()),
            };
        },
    });

    const clearHideTimer = useCallback(() => {
        if (hideTimerRef.current !== null) {
            window.clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
        }
    }, []);

    const scheduleHide = useCallback(() => {
        clearHideTimer();
        hideTimerRef.current = window.setTimeout(() => {
            hideTimerRef.current = null;
            if (openMenuRef.current || isDraggingRef.current || pointerDownInCellRef.current) return;
            const selCell = findSelectionCell(editor);
            const selTable = selCell?.closest('table') ?? null;
            if (selCell && selTable) {
                setActiveTarget((prev) =>
                    prev?.tableEl === selTable && prev.cellEl === selCell
                        ? prev
                        : { tableEl: selTable, cellEl: selCell },
                );
            } else {
                setActiveTarget(null);
            }
        }, 180);
    }, [clearHideTimer, editor]);

    const measure = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas || !activeTarget) {
            setMetrics(null);
            return;
        }
        const { tableEl, cellEl } = activeTarget;
        if (!canvas.contains(tableEl) || !tableEl.contains(cellEl)) {
            setMetrics(null);
            return;
        }
        const rowEl = cellEl.closest('tr');
        if (!rowEl) {
            setMetrics(null);
            return;
        }
        const canvasRect = canvas.getBoundingClientRect();
        const tableRect = tableEl.getBoundingClientRect();
        const rowRect = rowEl.getBoundingClientRect();
        const cellRect = cellEl.getBoundingClientRect();
        const firstRow = tableEl.rows[0];

        const colDividers: ColDivider[] = [];
        let colCount = 0;
        if (firstRow) {
            for (let i = 0; i < firstRow.cells.length; i++) {
                const colCell = firstRow.cells[i]!;
                const span = Math.max(1, colCell.colSpan || 1);
                colCount += span;
                if (i < firstRow.cells.length - 1) {
                    const colCellRect = colCell.getBoundingClientRect();
                    colDividers.push({ colIndex: colCount - 1, left: colCellRect.right - canvasRect.left });
                }
            }
        }

        // Read phase: batch all layout reads before writing data-overflowing attributes to avoid forced reflows.
        const rowDividers: RowDivider[] = [];
        const overflowTargets: Array<{ cell: HTMLTableCellElement; clip: HTMLDivElement }> = [];
        for (let r = 0; r < tableEl.rows.length; r++) {
            const tr = tableEl.rows[r]!;
            const rRect = tr.getBoundingClientRect();
            rowDividers.push({
                rowIndex: r,
                rowEl: tr,
                top: rRect.bottom - canvasRect.top,
                height: rRect.height,
            });
            for (let c = 0; c < tr.cells.length; c++) {
                const cell = tr.cells[c]!;
                const clip = cell.querySelector<HTMLDivElement>(':scope > .note-cell-clip');
                if (clip) overflowTargets.push({ cell, clip });
            }
        }
        // Write phase: update overflow attributes after geometry reads complete.
        for (let i = 0; i < overflowTargets.length; i += 1) {
            const entry = overflowTargets[i]!;
            syncCellOverflowFlag(entry.cell, entry.clip);
        }

        let colIndex = 0;
        const siblings = rowEl.cells;
        for (let i = 0; i < siblings.length; i++) {
            if (siblings[i] === cellEl) break;
            colIndex += Math.max(1, siblings[i]!.colSpan || 1);
        }

        setMetrics({
            tableLeft: tableRect.left - canvasRect.left,
            tableTop: tableRect.top - canvasRect.top,
            tableWidth: tableRect.width,
            tableHeight: tableRect.height,
            rowTop: rowRect.top - canvasRect.top,
            rowHeight: rowRect.height,
            colLeft: cellRect.left - canvasRect.left,
            colWidth: cellRect.width,
            colIndex,
            rowCount: tableEl.rows.length,
            colCount,
            colDividers,
            rowDividers,
        });
    }, [activeTarget, canvasRef]);

    const measureRef = useRef(measure);
    measureRef.current = measure;

    const activeTargetRef = useRef<ActiveTableTarget | null>(activeTarget);
    activeTargetRef.current = activeTarget;

    const activeTableEl = activeTarget?.tableEl ?? null;
    useEffect(() => {
        measure();
        if (!activeTableEl) return;
        let rafId: number | null = null;
        const scheduleMeasureFromEvent = () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                measureRef.current();
            });
        };
        const onScrollOrResize = () => {
            clearPreview();
            scheduleMeasureFromEvent();
        };
        const initialRect = activeTableEl.getBoundingClientRect();
        let lastWidth = Math.round(initialRect.width);
        let lastHeight = Math.round(initialRect.height);
        const observer = new ResizeObserver(() => {
            const nextRect = activeTableEl.getBoundingClientRect();
            const nextWidth = Math.round(nextRect.width);
            const nextHeight = Math.round(nextRect.height);
            // Ignore ResizeObserver's initial fire right after observe() so hover preview timers stay alive.
            if (nextWidth !== lastWidth || nextHeight !== lastHeight) {
                lastWidth = nextWidth;
                lastHeight = nextHeight;
                clearPreview();
            }
            scheduleMeasureFromEvent();
        });
        window.addEventListener('resize', onScrollOrResize);
        const scrollParent = canvasRef.current?.closest('.notes-editor-scroll');
        scrollParent?.addEventListener('scroll', onScrollOrResize, { passive: true });
        observer.observe(activeTableEl);
        for (let r = 0; r < activeTableEl.rows.length; r += 1) {
            observer.observe(activeTableEl.rows[r]!);
        }
        return () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            window.removeEventListener('resize', onScrollOrResize);
            scrollParent?.removeEventListener('scroll', onScrollOrResize);
            observer.disconnect();
        };
    }, [activeTableEl, canvasRef, clearPreview, measure]);

    useEffect(() => {
        if (!editor || editor.isDestroyed) return;
        const canvas = canvasRef.current;
        let rafId: number | null = null;
        let upRafId: number | null = null;
        let blurRafId: number | null = null;

        const scheduleMeasure = () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                measureRef.current();
            });
        };

        const applyActiveCell = () => {
            if (isDraggingRef.current || pointerDownInCellRef.current) return;
            if (isMultiCellSelection(editor)) {
                const changed = syncActiveCellAttribute(canvas, null);
                clearPreview();
                if (changed) scheduleMeasure();
                return;
            }
            const selCell = findSelectionCell(editor);
            const changed = syncActiveCellAttribute(canvas, selCell);
            if (selCell && hoveredCellRef.current === selCell) clearPreview();
            if (changed) scheduleMeasure();
        };

        const syncFromEditor = () => {
            const inTable = editor.isActive('table');
            if (!inTable && !activeTargetRef.current) return;
            applyActiveCell();
            if (openMenuRef.current || isDraggingRef.current) return;
            const selCell = inTable ? findSelectionCell(editor) : null;
            const selTable = selCell?.closest('table') ?? null;
            if (selCell && selTable) {
                setActiveTarget((prev) =>
                    prev?.tableEl === selTable && prev.cellEl === selCell
                        ? prev
                        : { tableEl: selTable, cellEl: selCell },
                );
            } else if (!hideTimerRef.current) {
                setActiveTarget((prev) => (prev && canvas?.contains(prev.tableEl) ? prev : null));
            }
            scheduleMeasure();
        };

        // Defer expanding the clicked cell until mouseup and disable overlay pointer events while
        // dragging inside cells so multi-cell selection glides cleanly across row/column borders.
        const onMouseDown = (event: MouseEvent) => {
            if (event.button !== 0) return;
            clearPreview();
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-table-overlay="true"]')) return;
            if (target?.closest('.prose-editor td, .prose-editor th')) {
                pointerDownInCellRef.current = true;
                setIsPointerSelectingInCell(true);
            }
        };

        const endPointerSelection = () => {
            if (!pointerDownInCellRef.current) return;
            pointerDownInCellRef.current = false;
            setIsPointerSelectingInCell(false);
            if (upRafId !== null) window.cancelAnimationFrame(upRafId);
            upRafId = window.requestAnimationFrame(() => {
                upRafId = null;
                applyActiveCell();
                measureRef.current();
            });
        };

        const onBlur = () => {
            endPointerSelection();
            clearPreview();
            if (blurRafId !== null) window.cancelAnimationFrame(blurRafId);
            blurRafId = window.requestAnimationFrame(() => {
                blurRafId = null;
                if (!editor.isDestroyed && !editor.isFocused && !openMenuRef.current) {
                    const activeEl = document.activeElement;
                    if (!activeEl || !canvas?.contains(activeEl)) {
                        if (syncActiveCellAttribute(canvas, null)) {
                            measureRef.current();
                        }
                    }
                }
            });
        };

        syncFromEditor();
        canvas?.addEventListener('mousedown', onMouseDown, true);
        window.addEventListener('mouseup', endPointerSelection, true);
        window.addEventListener('dragend', endPointerSelection, true);
        window.addEventListener('pointercancel', endPointerSelection, true);
        editor.on('transaction', syncFromEditor);
        editor.on('focus', syncFromEditor);
        editor.on('blur', onBlur);
        return () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            if (upRafId !== null) window.cancelAnimationFrame(upRafId);
            if (blurRafId !== null) window.cancelAnimationFrame(blurRafId);
            canvas?.removeEventListener('mousedown', onMouseDown, true);
            window.removeEventListener('mouseup', endPointerSelection, true);
            window.removeEventListener('dragend', endPointerSelection, true);
            window.removeEventListener('pointercancel', endPointerSelection, true);
            editor.off('transaction', syncFromEditor);
            editor.off('focus', syncFromEditor);
            editor.off('blur', onBlur);
            syncActiveCellAttribute(canvas, null);
        };
    }, [canvasRef, clearPreview, editor]);

    useEffect(() => {
        if (colMenuOpen || rowMenuOpen) clearPreview();
    }, [colMenuOpen, rowMenuOpen, clearPreview]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const schedulePreviewForCell = (cell: HTMLTableCellElement) => {
            if (
                isDraggingRef.current ||
                pointerDownInCellRef.current ||
                openMenuRef.current ||
                isMultiCellSelection(editor) ||
                cell.getAttribute('data-active-cell') === 'true'
            ) {
                clearPreview();
                return;
            }
            const clip = cell.querySelector<HTMLDivElement>(':scope > .note-cell-clip');
            if (!clip || !syncCellOverflowFlag(cell, clip)) {
                clearPreview();
                return;
            }
            if (hoveredCellRef.current === cell) return;
            clearPreview();
            hoveredCellRef.current = cell;
            previewTimerRef.current = window.setTimeout(() => {
                previewTimerRef.current = null;
                if (
                    hoveredCellRef.current !== cell ||
                    isDraggingRef.current ||
                    pointerDownInCellRef.current ||
                    openMenuRef.current ||
                    isMultiCellSelection(editor) ||
                    cell.getAttribute('data-active-cell') === 'true' ||
                    !canvas.contains(cell)
                ) {
                    return;
                }
                const liveClip = cell.querySelector<HTMLDivElement>(':scope > .note-cell-clip');
                if (!liveClip || !syncCellOverflowFlag(cell, liveClip)) return;
                const html = buildSafeCellPreviewHtml(liveClip);
                if (!html.trim()) return;
                const rect = cell.getBoundingClientRect();
                setHoverPreview({
                    html,
                    rect: {
                        left: rect.left,
                        top: rect.top,
                        right: rect.right,
                        bottom: rect.bottom,
                        width: rect.width,
                        height: rect.height,
                    },
                    isHeader: cell.tagName === 'TH',
                });
            }, 180);
        };

        const onMouseMove = (event: MouseEvent) => {
            if (isDraggingRef.current || pointerDownInCellRef.current) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-table-overlay="true"]')) {
                clearHideTimer();
                clearPreview();
                return;
            }
            const cell = target?.closest<HTMLTableCellElement>('.prose-editor td, .prose-editor th');
            const table = cell?.closest('table');
            if (cell && table) {
                clearHideTimer();
                if (!openMenuRef.current) {
                    setActiveTarget((prev) =>
                        prev?.tableEl === table && prev.cellEl === cell
                            ? prev
                            : { tableEl: table, cellEl: cell },
                    );
                }
                schedulePreviewForCell(cell);
                return;
            }
            clearPreview();
            // Keep overlay controls visible across the small padding gaps between table edges and handles.
            const currentTable = activeTargetRef.current?.tableEl;
            if (
                currentTable &&
                canvas.contains(currentTable) &&
                isPointNearTable(currentTable, event.clientX, event.clientY)
            ) {
                clearHideTimer();
                return;
            }
            scheduleHide();
        };

        const onMouseLeave = () => {
            clearPreview();
            scheduleHide();
        };

        canvas.addEventListener('mousemove', onMouseMove, { passive: true });
        canvas.addEventListener('mouseleave', onMouseLeave);
        return () => {
            clearHideTimer();
            clearPreview();
            canvas.removeEventListener('mousemove', onMouseMove);
            canvas.removeEventListener('mouseleave', onMouseLeave);
        };
    }, [canvasRef, clearHideTimer, clearPreview, editor, scheduleHide]);

    return {
        activeTarget,
        setActiveTarget,
        metrics,
        colMenuOpen,
        setColMenuOpen,
        rowMenuOpen,
        setRowMenuOpen,
        closeMenus,
        dragIndicator,
        setDragIndicator,
        isDraggingRef,
        isPointerSelectingInCell,
        hoverPreview,
        clearPreview,
        registerDragCleanup,
        selectionState,
        clearHideTimer,
        scheduleHide,
        measure,
    };
}
