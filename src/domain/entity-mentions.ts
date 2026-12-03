import type { EntityType } from '../shared/contracts.js';
import { hasControlCharacters } from './validation.ts';

export interface EntityMentionReference {
    entityType: EntityType;
    id: string;
    label: string;
}

const VALID_ENTITY_TYPES = new Set<EntityType>(['project', 'note', 'task', 'document', 'contact']);
const UUID_VALUE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escapeMarkdownLabel(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
}

export function serializeEntityMentionMarkdown(reference: EntityMentionReference): string {
    const id = encodeURIComponent(reference.id);
    const label = escapeMarkdownLabel(reference.label.replace(/^@/, '').trim() || reference.entityType);
    if (reference.entityType === 'contact') {
        return `[@${label}](devledger-contact:${id})`;
    }
    return `[@${label}](devledger-ref:${reference.entityType}:${id})`;
}

export function parseEntityMentionMarkdownLink(href: string, text: string): EntityMentionReference | null {
    const contactPrefix = ['devledger-contact:', 'northstar-contact:'].find((prefix) =>
        href.startsWith(prefix),
    );
    if (contactPrefix) {
        try {
            const id = decodeURIComponent(href.slice(contactPrefix.length));
            if (!id || id.length > 128 || hasControlCharacters(id)) return null;
            const label = text.replace(/^@/, '').trim().slice(0, 120) || id;
            return { entityType: 'contact', id, label };
        } catch {
            return null;
        }
    }
    if (!href.startsWith('devledger-ref:')) return null;
    const remainder = href.slice('devledger-ref:'.length);
    const colon = remainder.indexOf(':');
    if (colon <= 0) return null;
    const rawType = remainder.slice(0, colon) as EntityType;
    if (!VALID_ENTITY_TYPES.has(rawType)) return null;
    try {
        const id = decodeURIComponent(remainder.slice(colon + 1));
        if (!id || id.length > 128 || hasControlCharacters(id)) return null;
        const label = text.replace(/^@/, '').trim().slice(0, 120) || id;
        return { entityType: rawType, id, label };
    } catch {
        return null;
    }
}

/**
 * Extracts validated structured entity mention references from persisted note HTML.
 * Ignores plain `@text` tokens so normal prose never creates false-positive backlinks.
 */
export function extractMentionRefsFromHtml(html: string): Array<{ entityType: EntityType; id: string }> {
    if (!html || !html.includes('data-type="mention"')) return [];
    const seen = new Set<string>();
    const results: Array<{ entityType: EntityType; id: string }> = [];
    const tagPattern = /<(?:a|span)\b([^>]*\bdata-type=["']mention["'][^>]*)>/gi;
    let match: RegExpExecArray | null;
    while ((match = tagPattern.exec(html)) !== null) {
        const attrs = match[1] ?? '';
        const typeMatch = /\bdata-entity-type=["']([^"']+)["']/i.exec(attrs);
        const idMatch =
            /\bdata-id=["']([^"']+)["']/i.exec(attrs) ?? /\bdata-contact-id=["']([^"']+)["']/i.exec(attrs);
        if (!idMatch) continue;
        const id = idMatch[1]!.trim();
        if (!UUID_VALUE_RE.test(id)) continue;
        const rawType = (typeMatch?.[1]?.trim() || 'contact') as EntityType;
        if (!VALID_ENTITY_TYPES.has(rawType)) continue;
        const key = `${rawType}:${id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({ entityType: rawType, id });
    }
    return results;
}
