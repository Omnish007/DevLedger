export const SECRET_BLOCK_PLACEHOLDER = '[Encrypted Secret Block — Locked]';

const SECRET_BLOCK_HTML_RE =
    /<(?:div|span)\b[^>]*\bdata-type=["']secret-block["'][^>]*>(?:[\s\S]*?<\/(?:div|span)>)?/gi;
const SECRET_BLOCK_MARKDOWN_RE = /\[Encrypted Secret Block[^\]]*\]\(devledger-secret:[^)\r\n]+\)/gi;
const INTERNAL_MENTION_MD_RE =
    /\[@((?:\\.|[^\]\r\n])+)\]\((?:(?:devledger|northstar)-contact:|devledger-ref:)[^)\r\n]+\)/g;
const INTERNAL_DATE_MD_RE = /\[((?:\\.|[^\]\r\n])+)\]\((?:devledger|northstar)-date:[^)\r\n]+\)/g;

function unescapeMarkdownLinkText(text: string): string {
    return text.replace(/\\([\\\]])/g, '$1');
}

/**
 * Removes any inline secret-block markers or unexpected secret payloads from note text
 * before passing content to search indexing, embeddings, AI summaries, or previews.
 */
export function stripProtectedBlocksForProcessing(content: string, replacement = ''): string {
    if (!content) return '';
    const lower = content.toLowerCase();
    if (!lower.includes('secret-block') && !lower.includes('devledger-secret:')) return content;
    return content
        .replace(SECRET_BLOCK_HTML_RE, replacement ? ` ${replacement} ` : ' ')
        .replace(SECRET_BLOCK_MARKDOWN_RE, replacement ? ` ${replacement} ` : ' ');
}

export function sanitizeNoteMarkdownForDefaultExport(markdown: string): string {
    if (!markdown) return '';
    return markdown.replace(SECRET_BLOCK_MARKDOWN_RE, SECRET_BLOCK_PLACEHOLDER);
}

/**
 * Formats serialized note Markdown for external chat platforms on clipboard copy:
 * strips internal DevLedger URI schemes (`devledger-date:`, `devledger-contact:`, `devledger-ref:`),
 * masks encrypted secret blocks, and keeps standard GFM formatting intact.
 */
export function sanitizeNoteMarkdownForClipboard(markdown: string): string {
    if (!markdown) return '';
    return sanitizeNoteMarkdownForDefaultExport(markdown)
        .replace(INTERNAL_MENTION_MD_RE, (_m, label: string) => `@${unescapeMarkdownLinkText(label)}`)
        .replace(INTERNAL_DATE_MD_RE, (_m, label: string) => unescapeMarkdownLinkText(label))
        .replace(/\r\n?/g, '\n')
        .replace(/^\n+|\n+$/g, '');
}
