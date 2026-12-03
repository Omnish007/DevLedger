export const SECRET_BLOCK_PLACEHOLDER = '[Encrypted Secret Block — Locked]';

const SECRET_BLOCK_HTML_RE =
    /<(?:div|span)\b[^>]*\bdata-type=["']secret-block["'][^>]*>(?:[\s\S]*?<\/(?:div|span)>)?/gi;
const SECRET_BLOCK_MARKDOWN_RE = /\[Encrypted Secret Block[^\]]*\]\(devledger-secret:[^)\r\n]+\)/gi;

/**
 * Removes any inline secret-block markers or unexpected secret payloads from note text
 * before passing content to search indexing, embeddings, AI summaries, or previews.
 */
export function stripProtectedBlocksForProcessing(content: string, replacement = ''): string {
    if (!content) return '';
    return content
        .replace(SECRET_BLOCK_HTML_RE, replacement ? ` ${replacement} ` : ' ')
        .replace(SECRET_BLOCK_MARKDOWN_RE, replacement ? ` ${replacement} ` : ' ');
}

export function sanitizeNoteMarkdownForDefaultExport(markdown: string): string {
    if (!markdown) return '';
    return markdown.replace(SECRET_BLOCK_MARKDOWN_RE, SECRET_BLOCK_PLACEHOLDER);
}
