import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import DOMPurify from 'dompurify';

export interface TableCellHoverPreviewData {
    html: string;
    rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
    isHeader: boolean;
}

const SAFE_PREVIEW_TAGS = [
    'p',
    'br',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'code',
    'pre',
    'ul',
    'ol',
    'li',
    'a',
    'span',
    'blockquote',
    'h1',
    'h2',
    'h3',
    'h4',
    'mark',
    'sup',
    'sub',
    'hr',
];

const SAFE_PREVIEW_ATTR = [
    'class',
    'href',
    'data-type',
    'data-variant',
    'data-reminder',
    'data-urgency',
    'data-checked',
];

/**
 * Produces a read-only, XSS-safe HTML snapshot of a table cell's `.note-cell-clip` content
 * without interactive controls or decrypted secret plaintext.
 */
export function buildSafeCellPreviewHtml(clip: HTMLDivElement): string {
    const clone = clip.cloneNode(true) as HTMLDivElement;

    const secretBlocks = clone.querySelectorAll('[data-type="secret-block"]');
    for (let i = 0; i < secretBlocks.length; i += 1) {
        const block = secretBlocks[i]!;
        const marker = document.createElement('p');
        marker.textContent = '[Encrypted secret block]';
        block.replaceWith(marker);
    }

    const forbidden = clone.querySelectorAll(
        'button, input, textarea, select, form, script, style, iframe, object, embed, svg',
    );
    for (let i = 0; i < forbidden.length; i += 1) {
        forbidden[i]!.remove();
    }

    const allEls = clone.querySelectorAll('*');
    for (let i = 0; i < allEls.length; i += 1) {
        const el = allEls[i]!;
        el.removeAttribute('id');
        el.removeAttribute('contenteditable');
        el.removeAttribute('tabindex');
        el.removeAttribute('style');
    }

    return DOMPurify.sanitize(clone.innerHTML, {
        ALLOWED_TAGS: SAFE_PREVIEW_TAGS,
        ALLOWED_ATTR: SAFE_PREVIEW_ATTR,
        ALLOW_DATA_ATTR: false,
    });
}

/**
 * Non-blocking (`pointer-events: none`) viewport-clamped hover preview for overflowing table cells.
 * Never steals clicks, focus, or drag-selection events from the ProseMirror editor.
 */
export function NoteTableCellHoverPreview({ preview }: { preview: TableCellHoverPreviewData | null }) {
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const [truncated, setTruncated] = useState(false);

    useLayoutEffect(() => {
        const el = bodyRef.current;
        if (!el || !preview) {
            setTruncated(false);
            return;
        }
        setTruncated(el.scrollHeight > el.clientHeight + 2);
    }, [preview]);

    if (!preview || typeof document === 'undefined') return null;

    const margin = 12;
    const bottomMargin = 42;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(
        Math.max(360, Math.min(preview.rect.width + 200, 560)),
        Math.max(240, vw - margin * 2),
    );
    const left = Math.max(margin, Math.min(vw - width - margin, preview.rect.left));

    const spaceBelow = vh - preview.rect.bottom - bottomMargin - 8;
    const spaceAbove = preview.rect.top - margin - 8;
    const placeAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableHeight = Math.max(120, Math.min(440, placeAbove ? spaceAbove : spaceBelow));
    const bodyMaxHeight = Math.max(76, availableHeight - 34);

    const positionStyle = placeAbove
        ? { left, bottom: vh - preview.rect.top + 8, width, maxHeight: availableHeight }
        : { left, top: Math.max(margin, preview.rect.bottom + 8), width, maxHeight: availableHeight };

    return createPortal(
        <div
            role="tooltip"
            data-testid="table-cell-hover-preview"
            aria-label={preview.isHeader ? 'Header cell preview' : 'Cell content preview'}
            style={positionStyle}
            className="pointer-events-none fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border/90 bg-popover text-popover-foreground shadow-[var(--shadow-popover)]"
        >
            <div
                ref={bodyRef}
                style={{ maxHeight: bodyMaxHeight }}
                className="prose-editor overflow-hidden px-3.5 py-2.5 text-[13px] leading-[1.6] break-words [overflow-wrap:anywhere] [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
                dangerouslySetInnerHTML={{ __html: preview.html }}
            />
            <div className="flex shrink-0 items-center justify-between border-t border-border/65 bg-surface-subtle/60 px-3 py-1 text-[10.5px] text-muted-foreground">
                <span>{preview.isHeader ? 'Header cell' : 'Full cell preview'}</span>
                <span>{truncated ? 'Click cell to read & edit all' : 'Click cell to edit'}</span>
            </div>
        </div>,
        document.body,
    );
}
