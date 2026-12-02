export const MAX_MARKDOWN_IMPORT_BYTES = 2 * 1024 * 1024;

function removeCodeExamples(markdown: string): string {
    const retained: string[] = [];
    let fence: { marker: '`' | '~'; length: number } | null = null;
    let canStartIndentedCode = true;
    for (const line of markdown.split(/\r?\n/)) {
        if (fence) {
            const closeMatch = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
            const closeMarker = closeMatch?.[1];
            if (closeMarker && closeMarker[0] === fence.marker && closeMarker.length >= fence.length) {
                fence = null;
                canStartIndentedCode = true;
            }
            continue;
        }
        const openMatch = /^ {0,3}(?:(`{3,})([^`]*)|(~{3,})(.*))$/.exec(line);
        const openMarker = openMatch?.[1] ?? openMatch?.[3];
        if (openMarker) {
            fence = { marker: openMarker[0] as '`' | '~', length: openMarker.length };
            canStartIndentedCode = true;
            continue;
        }
        if (/^[ \t]*$/.test(line)) {
            retained.push(line);
            canStartIndentedCode = true;
            continue;
        }
        if (canStartIndentedCode && /^(?: {4,}|\t)/.test(line)) {
            canStartIndentedCode = true;
            continue;
        }
        canStartIndentedCode = false;
        retained.push(line);
    }
    return retained.join('\n');
}

/** Validates imports before the Markdown parser is allowed to process embedded HTML. */
export function validateMarkdownImport(markdown: string): string | null {
    if (new TextEncoder().encode(markdown).byteLength > MAX_MARKDOWN_IMPORT_BYTES) {
        return 'Markdown files must be 2 MB or smaller.';
    }
    const activeContent = removeCodeExamples(markdown);
    const dangerous =
        /<\s*(?:script|style|iframe|object|embed|svg|math|form|input|button|video|audio|link|meta)\b|(?:[\s/])on[a-z][a-z0-9_-]*\s*=|javascript\s*:|data\s*:\s*text\/html/i;
    if (dangerous.test(activeContent)) {
        return 'Markdown import contains potentially active HTML or an unsafe URL. Remove it and try again.';
    }
    return null;
}
