import type { Editor } from '@tiptap/core';
import { formatNotionDateLabel, parseSmartDate, type SmartDateDisplayFormat } from '@domain/smart-date';
import type { SmartDateReference } from '@domain/smart-date-markdown';
import { atLocalTime, toDateString } from '@domain/smart-date-notion';

interface PendingReminderSyncEntry {
    promise: Promise<string | null>;
    claimed: boolean;
}

const pendingReminderSyncs = new Map<string, PendingReminderSyncEntry>();

export function createReminderSyncToken(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function registerPendingReminderSync(token: string, promise: Promise<string | null>): void {
    const safePromise = promise.catch(() => null);
    pendingReminderSyncs.set(token, { promise: safePromise, claimed: false });
    void safePromise.finally(() => {
        if (typeof globalThis.setTimeout === 'function') {
            const timer = globalThis.setTimeout(() => {
                pendingReminderSyncs.delete(token);
            }, 30_000);
            if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
                (timer as { unref: () => void }).unref();
            }
        }
    });
}

export function claimPendingReminderSync(token: string): void {
    const entry = pendingReminderSyncs.get(token);
    if (entry) entry.claimed = true;
}

export function isPendingReminderSyncClaimed(token: string): boolean {
    return pendingReminderSyncs.get(token)?.claimed ?? false;
}

export async function awaitPendingReminderSync(token: string): Promise<string | null> {
    const entry = pendingReminderSyncs.get(token);
    if (!entry) return null;
    return entry.promise;
}

export function attachSyncedReminderId(
    editor: Editor | null | undefined,
    date: string,
    reminderId: string | null,
    time?: string | null,
    syncToken?: string | null,
): void {
    if (!editor || editor.isDestroyed || !reminderId) return;
    editor.state.doc.descendants((node, pos) => {
        if (node.type.name !== 'smartDate' || !node.attrs['isReminder'] || node.attrs['reminderId']) {
            return true;
        }
        const matchesDate = node.attrs['date'] === date;
        const matchesTime = time === undefined || (node.attrs['time'] ?? null) === (time ?? null);
        const matches = syncToken ? node.attrs['syncToken'] === syncToken : matchesDate && matchesTime;
        if (matches) {
            editor.view.dispatch(
                editor.state.tr.setNodeMarkup(pos, undefined, {
                    ...node.attrs,
                    reminderId,
                    syncToken: null,
                }),
            );
            return false;
        }
        return true;
    });
}

export function isoDateToLocalDate(isoDate?: string | null): Date | undefined {
    if (!isoDate) return undefined;
    const parsed = new Date(`${isoDate}T12:00:00`);
    return Number.isFinite(parsed.getTime()) ? parsed : undefined;
}

export function buildDateAttrsFromSelection(params: {
    date: string;
    endDate?: string | null;
    time?: string | null;
    format?: SmartDateDisplayFormat;
    isReminder?: boolean;
    reminderId?: string | null;
}): SmartDateReference {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let time: string | null = null;
    let isoUtc: string | null = null;
    if (params.time && /^([01]\d|2[0-3]):([0-5]\d)$/.test(params.time)) {
        const [hourText, minuteText] = params.time.split(':');
        const local = isoDateToLocalDate(params.date);
        if (local) {
            time = params.time;
            isoUtc = atLocalTime(local, Number(hourText), Number(minuteText)).toISOString();
        }
    }
    const endDate =
        params.endDate && params.endDate >= params.date && params.endDate !== params.date
            ? params.endDate
            : null;
    const format = params.format ?? 'relative';
    const source = formatNotionDateLabel({ date: params.date, time, endDate, format });
    return {
        date: params.date,
        time,
        isoUtc,
        timezone,
        source,
        endDate,
        format,
        isReminder: Boolean(params.isReminder),
        reminderId: params.reminderId ?? null,
    };
}

export function parseIntoDateAttrs(
    input: string,
    options: {
        format?: SmartDateDisplayFormat | undefined;
        endDate?: string | null | undefined;
        forceReminder?: boolean | undefined;
        reminderId?: string | null | undefined;
    } = {},
): SmartDateReference {
    const parsed = parseSmartDate(input);
    return buildDateAttrsFromSelection({
        date: parsed.date,
        endDate: options.endDate ?? null,
        time: parsed.kind === 'datetime' ? parsed.time : null,
        format: options.format ?? 'relative',
        isReminder: options.forceReminder ?? Boolean(parsed.isReminder),
        reminderId: options.reminderId ?? null,
    });
}

export function computeReminderDueIso(date: string, time: string | null, offsetMinutes = 0): string {
    const base = isoDateToLocalDate(date) ?? new Date();
    const [hour, minute] =
        time && /^([01]\d|2[0-3]):([0-5]\d)$/.test(time) ? time.split(':').map(Number) : [9, 0];
    const target = atLocalTime(base, hour!, minute!);
    return new Date(target.getTime() - offsetMinutes * 60_000).toISOString();
}

export type ReminderUrgency = 'overdue' | 'today' | 'upcoming';

export function getReminderUrgency(date: string, time: string | null, now = new Date()): ReminderUrgency {
    if (!date) return 'upcoming';
    const todayIso = toDateString(now);
    if (date < todayIso) return 'overdue';
    if (date === todayIso) {
        if (time && /^([01]\d|2[0-3]):([0-5]\d)$/.test(time)) {
            const [hour, minute] = time.split(':').map(Number);
            const target = atLocalTime(isoDateToLocalDate(date) ?? now, hour!, minute!);
            if (target.getTime() < now.getTime()) return 'overdue';
        }
        return 'today';
    }
    return 'upcoming';
}

interface PendingDatePickerRequest {
    date: string;
    time: string | null;
    isReminder: boolean;
    requestedAt: number;
}

let pendingDatePicker: PendingDatePickerRequest | null = null;

export function schedulePendingDatePicker(
    reference: Pick<SmartDateReference, 'date' | 'time' | 'isReminder'>,
): void {
    pendingDatePicker = {
        date: reference.date,
        time: reference.time ?? null,
        isReminder: Boolean(reference.isReminder),
        requestedAt: Date.now(),
    };
}

export function consumePendingDatePicker(date: string, time: string | null, isReminder: boolean): boolean {
    if (!pendingDatePicker) return false;
    const isFresh = Date.now() - pendingDatePicker.requestedAt < 2500;
    const matches =
        pendingDatePicker.date === date &&
        (pendingDatePicker.time ?? null) === (time ?? null) &&
        pendingDatePicker.isReminder === isReminder;
    if (!isFresh || !matches) return false;
    pendingDatePicker = null;
    return true;
}

export function extractReminderContextText(
    editor: Editor | null | undefined,
    pos?: number,
): string | undefined {
    if (!editor || editor.isDestroyed) return undefined;
    const clampedPos =
        typeof pos === 'number' && Number.isFinite(pos)
            ? Math.max(0, Math.min(pos, editor.state.doc.content.size))
            : editor.state.selection.from;
    const resolved = editor.state.doc.resolve(clampedPos);
    for (let depth = resolved.depth; depth >= 0; depth -= 1) {
        const block = resolved.node(depth);
        if (!block.isTextblock) continue;
        const text = block
            .textBetween(0, block.content.size, ' ', (leaf) =>
                leaf.type.name === 'mention'
                    ? `@${String(leaf.attrs['label'] ?? leaf.attrs['id'] ?? '')}`
                    : '',
            )
            .replace(/\s+/g, ' ')
            .trim();
        if (text) return text.slice(0, 400);
    }
    return undefined;
}

export function insertSmartDateIntoEditor(params: {
    editor: Editor | null;
    reference: SmartDateReference;
    getNoteId: () => string | null;
    syncNoteReminder: (
        attrs: SmartDateReference,
        dueAtIso: string | null,
        noteText?: string,
    ) => Promise<string | null>;
    onReminderError: (caught: unknown) => void;
}): void {
    const { editor, reference, getNoteId, syncNoteReminder, onReminderError } = params;
    if (!editor || editor.isDestroyed) return;
    const originNoteId = getNoteId();
    const syncToken = reference.isReminder ? createReminderSyncToken() : null;
    const insertedAttrs = syncToken ? { ...reference, syncToken } : reference;
    editor
        .chain()
        .focus()
        .insertContent([
            { type: 'smartDate', attrs: insertedAttrs },
            { type: 'text', text: ' ' },
        ])
        .run();
    if (reference.isReminder) {
        const contextText = extractReminderContextText(editor);
        const syncPromise = syncNoteReminder(
            reference,
            reference.isoUtc ?? computeReminderDueIso(reference.date, reference.time),
            contextText,
        );
        if (syncToken) registerPendingReminderSync(syncToken, syncPromise);
        void syncPromise
            .then((id) => {
                if (getNoteId() !== originNoteId) return;
                if (syncToken && isPendingReminderSyncClaimed(syncToken)) return;
                attachSyncedReminderId(editor, reference.date, id, reference.time, syncToken);
            })
            .catch(onReminderError);
    }
}

export async function syncSmartNoteReminder(params: {
    noteId: string | null;
    locked: boolean;
    noteTitle: string;
    attrs: SmartDateReference;
    dueAtIso: string | null;
    noteText?: string | undefined;
}): Promise<string | null> {
    const { noteId, locked, noteTitle, attrs, dueAtIso, noteText } = params;
    if (!noteId) return attrs.reminderId ?? null;
    if (locked) throw new Error('Remove the vault lock from this note to schedule reminders.');
    if (!dueAtIso) {
        if (attrs.reminderId) {
            await window.devLedger.operations
                .updateReminder(attrs.reminderId, 'dismiss')
                .catch(() => undefined);
        }
        return null;
    }
    if (attrs.reminderId) {
        const updated = await window.devLedger.operations.updateReminder(
            attrs.reminderId,
            'reschedule',
            dueAtIso,
        );
        return updated.id;
    }
    const contextMessage = noteText?.trim() || attrs.source || noteTitle || 'Note reminder';
    const created = await window.devLedger.operations.createReminder(
        'note',
        noteId,
        dueAtIso,
        contextMessage,
    );
    return created.id;
}

export { toDateString };
