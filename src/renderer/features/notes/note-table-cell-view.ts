import type { NodeViewRendererProps } from '@tiptap/core';

type ProseMirrorNode = NodeViewRendererProps['node'];

export function syncCellOverflowFlag(cell: HTMLTableCellElement, clip: HTMLDivElement): boolean {
    const isOverflowing =
        clip.scrollHeight > clip.clientHeight + 2 || clip.scrollWidth > clip.clientWidth + 2;
    if (isOverflowing) cell.setAttribute('data-overflowing', 'true');
    else cell.removeAttribute('data-overflowing');
    return isOverflowing;
}

function applyCellAttributes(cell: HTMLTableCellElement, node: ProseMirrorNode): void {
    const colspan = Number(node.attrs['colspan'] ?? 1);
    const rowspan = Number(node.attrs['rowspan'] ?? 1);
    cell.colSpan = colspan > 1 ? colspan : 1;
    cell.rowSpan = rowspan > 1 ? rowspan : 1;

    const colWidthPct = node.attrs['colWidthPct'];
    const pct = colWidthPct === null || colWidthPct === undefined ? NaN : Number(colWidthPct);
    if (Number.isFinite(pct) && pct > 5 && pct < 96) {
        cell.setAttribute('data-col-width', String(pct));
        cell.style.width = `${pct}%`;
    } else {
        cell.removeAttribute('data-col-width');
        cell.style.width = '';
    }

    const colwidth = node.attrs['colwidth'];
    if (Array.isArray(colwidth) && colwidth.length > 0) {
        cell.setAttribute('colwidth', colwidth.join(','));
    } else {
        cell.removeAttribute('colwidth');
    }

    const align = node.attrs['align'];
    cell.style.textAlign = align === 'left' || align === 'center' || align === 'right' ? align : '';

    const bg = node.attrs['backgroundColor'];
    cell.style.backgroundColor = typeof bg === 'string' ? bg : '';
}

/**
 * Lightweight table cell NodeView wrapping ProseMirror content in `.note-cell-clip`
 * so long cell content stays clipped to row height until hovered (preview) or clicked/activated.
 * Ignores UI-only attribute toggles so ProseMirror's DOMObserver never fights drag selection.
 */
export function createTableCellNodeView(tagName: 'td' | 'th') {
    return ({ node, HTMLAttributes }: NodeViewRendererProps) => {
        let currentNode = node;
        const cell = document.createElement(tagName);
        for (const [key, value] of Object.entries(HTMLAttributes)) {
            if (value !== null && value !== undefined && key !== 'style' && key !== 'class') {
                cell.setAttribute(key, String(value));
            }
        }
        applyCellAttributes(cell, currentNode);

        const clip = document.createElement('div');
        clip.className = 'note-cell-clip';
        cell.appendChild(clip);

        let rafId: number | null = null;
        const scheduleOverflowCheck = () => {
            if (rafId !== null) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(() => {
                rafId = null;
                syncCellOverflowFlag(cell, clip);
            });
        };
        scheduleOverflowCheck();

        return {
            dom: cell,
            contentDOM: clip,
            update(updatedNode: ProseMirrorNode) {
                if (updatedNode.type !== currentNode.type) return false;
                currentNode = updatedNode;
                applyCellAttributes(cell, updatedNode);
                scheduleOverflowCheck();
                return true;
            },
            ignoreMutation(record: { type: string; target: Node; attributeName?: string | null }) {
                if (record.type === 'attributes' && record.target === cell) {
                    return (
                        record.attributeName === 'data-overflowing' ||
                        record.attributeName === 'data-active-cell'
                    );
                }
                return false;
            },
            destroy() {
                if (rafId !== null) {
                    window.cancelAnimationFrame(rafId);
                    rafId = null;
                }
            },
        };
    };
}
