import DOMPurify from 'dompurify';

export const MAX_MERMAID_BYTES = 50 * 1024;
export const MAX_MERMAID_LINES = 500;

const SUPPORTED_DIAGRAM_HINT =
    'flowchart, sequenceDiagram, classDiagram, erDiagram, stateDiagram-v2, gantt, gitGraph, mindmap, timeline';

/**
 * Validates Mermaid diagram source size and line-count bounds before parsing/rendering.
 */
export function validateMermaidSource(source: string): string | null {
    const trimmed = source.trim();
    if (!trimmed) {
        return `Diagram source is empty. Enter valid Mermaid syntax (${SUPPORTED_DIAGRAM_HINT}).`;
    }
    const lines = source.split(/\r?\n/);
    if (lines.length > MAX_MERMAID_LINES) {
        return `Mermaid diagram exceeds ${MAX_MERMAID_LINES} lines (${lines.length} lines). Split into smaller diagrams.`;
    }
    const byteLength = new TextEncoder().encode(source).byteLength;
    if (byteLength > MAX_MERMAID_BYTES) {
        return `Mermaid diagram exceeds 50 KB limit (${Math.ceil(byteLength / 1024)} KB).`;
    }
    return null;
}

/**
 * Sanitizes rendered Mermaid SVG output against script/foreignObject/event-handler payloads.
 */
export function sanitizeMermaidSvg(rawSvg: string): string {
    if (!rawSvg.trim()) return '';
    const cleanedFallback = rawSvg
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

    if (typeof window === 'undefined' || typeof DOMPurify?.sanitize !== 'function') {
        return cleanedFallback;
    }

    return DOMPurify.sanitize(cleanedFallback, {
        USE_PROFILES: { svg: true, svgFilters: true },
        ADD_TAGS: ['marker', 'defs', 'style', 'pattern'],
        FORBID_TAGS: ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video'],
        FORBID_ATTR: [
            'onload',
            'onerror',
            'onclick',
            'onmouseover',
            'onmouseout',
            'onmouseenter',
            'onmouseleave',
            'onfocus',
            'onblur',
        ],
    });
}

/**
 * Formats Mermaid parser failures cleanly for inline UI display.
 */
export function formatMermaidRenderError(caught: unknown): string {
    const raw =
        caught instanceof Error
            ? caught.message
            : typeof caught === 'string'
              ? caught
              : 'Mermaid diagram syntax could not be rendered.';
    const firstLines = raw
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(' · ');
    return firstLines || 'Mermaid diagram syntax could not be rendered.';
}
