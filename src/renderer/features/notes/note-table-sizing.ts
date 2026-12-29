import { findParentNodeClosestToPos, type Editor } from '@tiptap/core';

export function resolveCellDocPos(editor: Editor, cellEl: HTMLTableCellElement): number | null {
    try {
        const innerTarget = cellEl.querySelector(':scope > .note-cell-clip') ?? cellEl;
        const rawPos = editor.view.posAtDOM(innerTarget, 0);
        const clamped = Math.max(0, Math.min(editor.state.doc.content.size, rawPos));
        const $pos = editor.state.doc.resolve(clamped);
        // Find the first text position inside the cell when it begins with a paragraph/textblock,
        // or return the safe clamped inner position for block-only cells (lists, code blocks, etc.).
        if ($pos.nodeAfter?.isTextblock) {
            return Math.min(editor.state.doc.content.size, clamped + 1);
        }
        return Math.max(1, Math.min(editor.state.doc.content.size, clamped));
    } catch {
        return null;
    }
}

export function resolveCellNodePos(editor: Editor, cellEl: HTMLTableCellElement): number | null {
    const insidePos = resolveCellDocPos(editor, cellEl);
    if (insidePos === null) return null;
    try {
        const $pos = editor.state.doc.resolve(insidePos);
        const cellMatch = findParentNodeClosestToPos(
            $pos,
            (node) => node.type.name === 'tableCell' || node.type.name === 'tableHeader',
        );
        return cellMatch ? cellMatch.pos : null;
    } catch {
        return null;
    }
}

export function resolveRowSelectionBounds(
    editor: Editor,
    rowEl: HTMLTableRowElement,
): { anchorCell: number; headCell: number } | null {
    const firstCell = rowEl.cells[0];
    if (!firstCell) return null;
    const insidePos = resolveCellDocPos(editor, firstCell);
    if (insidePos === null) return null;
    const rowMatch = findParentNodeClosestToPos(
        editor.state.doc.resolve(insidePos),
        (node) => node.type.name === 'tableRow',
    );
    if (!rowMatch || rowMatch.node.childCount === 0) return null;

    let firstCellPos: number | null = null;
    let lastCellPos: number | null = null;
    rowMatch.node.forEach((_cellNode, offset) => {
        const pos = rowMatch.start + offset;
        if (firstCellPos === null) firstCellPos = pos;
        lastCellPos = pos;
    });
    if (firstCellPos === null || lastCellPos === null) return null;
    return { anchorCell: firstCellPos, headCell: lastCellPos };
}

export function resolveColSelectionBounds(
    editor: Editor,
    cellEl: HTMLTableCellElement,
    colIndex: number,
): { anchorCell: number; headCell: number } | null {
    const insidePos = resolveCellDocPos(editor, cellEl);
    if (insidePos === null) return null;
    const tableMatch = findParentNodeClosestToPos(
        editor.state.doc.resolve(insidePos),
        (node) => node.type.name === 'table',
    );
    if (!tableMatch) return null;

    const rowspans = new Map<number, number>();
    let firstCellPos: number | null = null;
    let lastCellPos: number | null = null;

    tableMatch.node.forEach((rowNode, rowOffset) => {
        let col = 0;
        rowNode.forEach((cellNode, cellOffset) => {
            while ((rowspans.get(col) ?? 0) > 0) {
                rowspans.set(col, (rowspans.get(col) ?? 1) - 1);
                col += 1;
            }
            const colspan = Math.max(1, Number(cellNode.attrs['colspan'] ?? 1));
            const rowspan = Math.max(1, Number(cellNode.attrs['rowspan'] ?? 1));
            if (colIndex >= col && colIndex < col + colspan) {
                const pos = tableMatch.start + rowOffset + 1 + cellOffset;
                if (firstCellPos === null) firstCellPos = pos;
                lastCellPos = pos;
            }
            if (rowspan > 1) {
                for (let s = 0; s < colspan; s++) {
                    rowspans.set(col + s, rowspan - 1);
                }
            }
            col += colspan;
        });
        for (const [slot, rem] of rowspans.entries()) {
            if (rem > 0 && slot >= col) rowspans.set(slot, rem - 1);
        }
    });

    if (firstCellPos === null || lastCellPos === null) return null;
    return { anchorCell: firstCellPos, headCell: lastCellPos };
}

export function isCellInsideCurrentSelection(editor: Editor, cellEl: HTMLTableCellElement): boolean {
    const cellNodePos = resolveCellNodePos(editor, cellEl);
    if (cellNodePos === null) return false;
    const cellNode = editor.state.doc.nodeAt(cellNodePos);
    if (!cellNode) return false;
    const cellEnd = cellNodePos + cellNode.nodeSize;
    return editor.state.selection.ranges.some(
        (range) => range.$from.pos >= cellNodePos && range.$to.pos <= cellEnd,
    );
}

export function readDomColumnPcts(tableEl: HTMLTableElement): number[] {
    const firstRow = tableEl.rows[0];
    const total = tableEl.getBoundingClientRect().width;
    if (!firstRow || total <= 0) return [];
    const widths: number[] = [];
    for (let i = 0; i < firstRow.cells.length; i++) {
        const cell = firstRow.cells[i]!;
        const span = Math.max(1, cell.colSpan || 1);
        const w = cell.getBoundingClientRect().width;
        const pct = Number((((w / total) * 100) / span).toFixed(1));
        for (let s = 0; s < span; s++) widths.push(pct);
    }
    return widths;
}

export function applyLiveDomColumnPcts(tableEl: HTMLTableElement, pcts: (number | null)[]): void {
    for (let r = 0; r < tableEl.rows.length; r++) {
        const row = tableEl.rows[r]!;
        let colIdx = 0;
        for (let c = 0; c < row.cells.length; c++) {
            const cell = row.cells[c]!;
            const span = Math.max(1, cell.colSpan || 1);
            if (span === 1 && colIdx < pcts.length) {
                const pct = pcts[colIdx];
                cell.style.width = pct !== null && pct !== undefined ? `${pct}%` : '';
            } else {
                cell.style.width = '';
            }
            colIdx += span;
        }
    }
}

export function commitColumnWidthsPct(
    editor: Editor,
    cellEl: HTMLTableCellElement,
    pcts: (number | null)[],
): void {
    if (editor.isDestroyed) return;
    const pos = resolveCellDocPos(editor, cellEl);
    if (pos === null) return;
    const $pos = editor.state.doc.resolve(pos);
    const tableMatch = findParentNodeClosestToPos($pos, (node) => node.type.name === 'table');
    if (!tableMatch) return;

    const start = tableMatch.start;
    const tr = editor.state.tr;
    const rowspans = new Map<number, number>();

    tableMatch.node.forEach((rowNode, rowOffset) => {
        let col = 0;
        rowNode.forEach((cellNode, cellOffset) => {
            while ((rowspans.get(col) ?? 0) > 0) {
                rowspans.set(col, (rowspans.get(col) ?? 1) - 1);
                col += 1;
            }
            const colspan = Math.max(1, Number(cellNode.attrs['colspan'] ?? 1));
            const rowspan = Math.max(1, Number(cellNode.attrs['rowspan'] ?? 1));
            if (rowspan > 1) {
                for (let s = 0; s < colspan; s++) {
                    rowspans.set(col + s, rowspan - 1);
                }
            }
            const nextWidth = colspan === 1 ? (pcts[col] ?? null) : null;
            if ((cellNode.attrs['colWidthPct'] ?? null) !== nextWidth) {
                tr.setNodeMarkup(start + rowOffset + 1 + cellOffset, undefined, {
                    ...cellNode.attrs,
                    colWidthPct: nextWidth,
                });
            }
            col += colspan;
        });
        for (const [slot, rem] of rowspans.entries()) {
            if (rem > 0 && slot >= col) {
                rowspans.set(slot, rem - 1);
            }
        }
    });
    if (tr.docChanged) editor.view.dispatch(tr);
}

export function setColumnWidthPreset(
    editor: Editor,
    tableEl: HTMLTableElement,
    cellEl: HTMLTableCellElement,
    colIndex: number,
    targetPct: number | null,
): void {
    const firstRow = tableEl.rows[0];
    let colCount = 0;
    if (firstRow) {
        for (let i = 0; i < firstRow.cells.length; i++) {
            colCount += Math.max(1, firstRow.cells[i]!.colSpan || 1);
        }
    }
    if (colCount <= 1) return;
    if (targetPct === null) {
        applyLiveDomColumnPcts(tableEl, Array<null>(colCount).fill(null));
        commitColumnWidthsPct(editor, cellEl, Array<null>(colCount).fill(null));
        return;
    }
    const clampedTarget = Math.min(80, Math.max(12, targetPct));
    const current = readDomColumnPcts(tableEl);
    if (current.length !== colCount) return;
    const othersSum = current.reduce((acc, val, idx) => (idx === colIndex ? acc : acc + val), 0);
    const remaining = 100 - clampedTarget;
    const next = current.map((val, idx) => {
        if (idx === colIndex) return Number(clampedTarget.toFixed(1));
        if (othersSum <= 0) return Number((remaining / (colCount - 1)).toFixed(1));
        return Number(Math.max(10, (val / othersSum) * remaining).toFixed(1));
    });
    applyLiveDomColumnPcts(tableEl, next);
    commitColumnWidthsPct(editor, cellEl, next);
}

export function commitRowHeight(editor: Editor, cellEl: HTMLTableCellElement, heightPx: number | null): void {
    if (editor.isDestroyed) return;
    const pos = resolveCellDocPos(editor, cellEl);
    if (pos === null) return;
    const $pos = editor.state.doc.resolve(pos);
    const rowMatch = findParentNodeClosestToPos($pos, (node) => node.type.name === 'tableRow');
    if (!rowMatch) return;

    const normalized = heightPx !== null ? Math.min(480, Math.max(32, Math.round(heightPx))) : null;
    if ((rowMatch.node.attrs['rowHeight'] ?? null) === normalized) return;
    const tr = editor.state.tr.setNodeMarkup(rowMatch.pos, undefined, {
        ...rowMatch.node.attrs,
        rowHeight: normalized,
    });
    editor.view.dispatch(tr);
}

export function resetAllTableSizes(editor: Editor): void {
    if (editor.isDestroyed || !editor.isActive('table')) return;
    const $pos = editor.state.selection.$from;
    const tableMatch = findParentNodeClosestToPos($pos, (node) => node.type.name === 'table');
    if (!tableMatch) return;

    const tr = editor.state.tr;
    const start = tableMatch.start;
    tableMatch.node.descendants((node, pos) => {
        if (node.type.name === 'tableRow' && node.attrs['rowHeight'] != null) {
            tr.setNodeMarkup(start + pos, undefined, { ...node.attrs, rowHeight: null });
        } else if (
            (node.type.name === 'tableCell' || node.type.name === 'tableHeader') &&
            node.attrs['colWidthPct'] != null
        ) {
            tr.setNodeMarkup(start + pos, undefined, { ...node.attrs, colWidthPct: null });
        }
        return true;
    });
    if (tr.docChanged) editor.view.dispatch(tr);
}
