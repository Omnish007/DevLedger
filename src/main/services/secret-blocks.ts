import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
    SecretBlockKind,
    SecretBlockRevealResult,
    SecretBlockSummary,
    SecretCopyResult,
} from '../../shared/contracts.js';
import { decryptVaultPayload, encryptVaultPayload } from './vault-crypto.ts';
import type { VaultService } from './vault.ts';

export interface SecretClipboardAdapter {
    readText(): string | Promise<string>;
    writeText(text: string): void | Promise<void>;
}

export interface CreateSecretBlockInput {
    noteId: string;
    label: string;
    kind: SecretBlockKind;
    plaintext: string;
}

export interface UpdateSecretBlockInput {
    label?: string | undefined;
    kind?: SecretBlockKind | undefined;
    plaintext?: string | undefined;
}

const VALID_KINDS = new Set<SecretBlockKind>([
    'env',
    'ssh',
    'token',
    'credentials',
    'database',
    'deployment',
    'generic',
]);

const SECRET_BLOCK_AAD_PREFIX = 'devledger-secret-block-v1:';
const MAX_LABEL_LENGTH = 120;
const MAX_PLAINTEXT_BYTES = 64 * 1024;
const DEFAULT_CLIPBOARD_CLEAR_SECONDS = 30;
const CLIPBOARD_DISCLAIMER =
    'Copied temporarily. Clipboard is cleared after 30 seconds if unchanged, though OS clipboard history may still retain items.';

const SECRET_MD_LINK_RE = /\[Encrypted Secret Block[^\]]*\]\(devledger-secret:([a-z-]+):([a-zA-Z0-9-]+)\)/gi;
const SECRET_HTML_NODE_RE = /<div\b[^>]*\bdata-type=["']secret-block["'][^>]*>(?:[\s\S]*?<\/div>)?/gi;
const SECRET_ID_ATTR_RE = /\bdata-secret-id=["']([a-zA-Z0-9-]+)["']/i;

interface SecretBlockRow {
    id: string;
    note_id: string;
    label: string;
    kind: string;
    ciphertext: Buffer;
    nonce: string;
    tag: string;
    cipher_version: number;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
    note_locked: number;
    note_deleted_at: string | null;
}

function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex');
}

function nowIso(): string {
    return new Date().toISOString();
}

function fenceForPlaintext(plaintext: string): string {
    let fence = '```';
    while (plaintext.includes(fence)) {
        fence += '`';
    }
    return fence;
}

export class SecretBlockService {
    private readonly db: Database.Database;
    private readonly vault: VaultService;
    private readonly clipboard: SecretClipboardAdapter | null;
    private clipboardTimer: NodeJS.Timeout | null = null;
    private pendingClipboardHash: string | null = null;

    constructor(db: Database.Database, vault: VaultService, clipboard?: SecretClipboardAdapter) {
        this.db = db;
        this.vault = vault;
        this.clipboard = clipboard ?? null;
    }

    private buildAad(blockId: string, noteId: string): Buffer {
        return Buffer.from(`${SECRET_BLOCK_AAD_PREFIX}${blockId}:${noteId}`, 'utf8');
    }

    private assertKind(kind: SecretBlockKind): SecretBlockKind {
        if (!VALID_KINDS.has(kind)) {
            throw new Error('Invalid secret block category.');
        }
        return kind;
    }

    private assertLabel(label: string): string {
        const trimmed = label.trim();
        if (!trimmed) {
            throw new Error('Secret block label is required.');
        }
        if (trimmed.length > MAX_LABEL_LENGTH) {
            throw new Error(`Secret block label must be ${MAX_LABEL_LENGTH} characters or fewer.`);
        }
        return trimmed;
    }

    private assertPlaintext(plaintext: string): string {
        if (!plaintext || Buffer.byteLength(plaintext, 'utf8') === 0) {
            throw new Error('Secret content cannot be empty.');
        }
        if (Buffer.byteLength(plaintext, 'utf8') > MAX_PLAINTEXT_BYTES) {
            throw new Error('Secret content exceeds the 64 KB limit.');
        }
        return plaintext;
    }

    private assertActiveNote(noteId: string): void {
        const row = this.db.prepare('SELECT id, deleted_at FROM notes WHERE id = ?').get(noteId) as
            { id: string; deleted_at: string | null } | undefined;
        if (!row || row.deleted_at !== null) {
            throw new Error('Target note not found or is in Trash.');
        }
    }

    private addMetadataActivity(noteId: string, eventType: string, summary: string): void {
        this.db
            .prepare(
                'INSERT INTO activity_events (id, entity_type, entity_id, event_type, summary, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .run(randomUUID(), 'note', noteId, eventType, summary, nowIso());
    }

    private loadRow(blockId: string): SecretBlockRow {
        const row = this.db
            .prepare(
                `SELECT s.*, n.locked AS note_locked, n.deleted_at AS note_deleted_at
                 FROM note_secret_blocks s
                 JOIN notes n ON n.id = s.note_id
                 WHERE s.id = ? AND s.deleted_at IS NULL`,
            )
            .get(blockId) as SecretBlockRow | undefined;
        if (!row || row.note_deleted_at !== null) {
            throw new Error('Encrypted secret block not found.');
        }
        if (row.cipher_version !== 1) {
            throw new Error('Unsupported secret block cipher version.');
        }
        return row;
    }

    private mapSummary(row: {
        id: string;
        note_id: string;
        label: string;
        kind: string;
        created_at: string;
        updated_at: string;
    }): SecretBlockSummary {
        return {
            id: row.id,
            noteId: row.note_id,
            label: row.label,
            kind: this.assertKind(row.kind as SecretBlockKind),
            createdAt: row.created_at,
            updatedAt: row.updated_at,
        };
    }

    private decryptRow(key: Buffer, row: SecretBlockRow): string {
        let plainBuffer: Buffer | null = null;
        try {
            const ciphertextB64 = Buffer.isBuffer(row.ciphertext)
                ? row.ciphertext.toString('base64')
                : Buffer.from(row.ciphertext).toString('base64');
            plainBuffer = decryptVaultPayload(
                key,
                {
                    nonce: row.nonce,
                    ciphertext: ciphertextB64,
                    tag: row.tag,
                },
                this.buildAad(row.id, row.note_id),
            );
            return plainBuffer.toString('utf8');
        } catch {
            throw new Error('Secret block could not be decrypted. Ciphertext integrity check failed.');
        } finally {
            plainBuffer?.fill(0);
        }
    }

    create(input: CreateSecretBlockInput): SecretBlockSummary {
        const key = this.vault.copyEncryptionKey();
        const label = this.assertLabel(input.label);
        const kind = this.assertKind(input.kind);
        const plaintext = this.assertPlaintext(input.plaintext);
        const plainBuffer = Buffer.from(plaintext, 'utf8');
        try {
            this.assertActiveNote(input.noteId);
            const id = randomUUID();
            const now = nowIso();
            const encrypted = encryptVaultPayload(key, plainBuffer, this.buildAad(id, input.noteId));
            const tx = this.db.transaction(() => {
                this.db
                    .prepare(
                        `INSERT INTO note_secret_blocks
                         (id, note_id, label, kind, ciphertext, nonce, tag, cipher_version, created_at, updated_at, deleted_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, NULL)`,
                    )
                    .run(
                        id,
                        input.noteId,
                        label,
                        kind,
                        Buffer.from(encrypted.ciphertext, 'base64'),
                        encrypted.nonce,
                        encrypted.tag,
                        now,
                        now,
                    );
                this.addMetadataActivity(input.noteId, 'secret_created', 'Added an encrypted secret block');
            });
            tx.immediate();
            return { id, noteId: input.noteId, label, kind, createdAt: now, updatedAt: now };
        } finally {
            plainBuffer.fill(0);
            key.fill(0);
        }
    }

    listForNote(noteId: string): SecretBlockSummary[] {
        const unlocked = this.vault.status().unlocked;
        const rows = this.db
            .prepare(
                `SELECT s.id, s.note_id, s.label, s.kind, s.created_at, s.updated_at, n.locked AS note_locked
                 FROM note_secret_blocks s
                 JOIN notes n ON n.id = s.note_id
                 WHERE s.note_id = ? AND s.deleted_at IS NULL AND n.deleted_at IS NULL
                 ORDER BY s.created_at ASC`,
            )
            .all(noteId) as Array<{
            id: string;
            note_id: string;
            label: string;
            kind: string;
            created_at: string;
            updated_at: string;
            note_locked: number;
        }>;
        if (rows.some((row) => row.note_locked === 1) && !unlocked) {
            return [];
        }
        return rows.map((row) => this.mapSummary(row));
    }

    reveal(blockId: string): SecretBlockRevealResult {
        const key = this.vault.copyEncryptionKey();
        try {
            const row = this.loadRow(blockId);
            const plaintext = this.decryptRow(key, row);
            return {
                ...this.mapSummary(row),
                plaintext,
            };
        } finally {
            key.fill(0);
        }
    }

    update(blockId: string, input: UpdateSecretBlockInput): SecretBlockSummary {
        const key = this.vault.copyEncryptionKey();
        try {
            const row = this.loadRow(blockId);
            // Verify integrity before accepting metadata or ciphertext updates.
            this.decryptRow(key, row);
            const nextLabel = input.label !== undefined ? this.assertLabel(input.label) : row.label;
            const nextKind =
                input.kind !== undefined
                    ? this.assertKind(input.kind)
                    : this.assertKind(row.kind as SecretBlockKind);
            const now = nowIso();

            if (input.plaintext !== undefined) {
                const validatedPlaintext = this.assertPlaintext(input.plaintext);
                const plainBuffer = Buffer.from(validatedPlaintext, 'utf8');
                try {
                    const encrypted = encryptVaultPayload(
                        key,
                        plainBuffer,
                        this.buildAad(row.id, row.note_id),
                    );
                    const tx = this.db.transaction(() => {
                        this.db
                            .prepare(
                                `UPDATE note_secret_blocks
                                 SET label = ?, kind = ?, ciphertext = ?, nonce = ?, tag = ?, updated_at = ?
                                 WHERE id = ? AND deleted_at IS NULL`,
                            )
                            .run(
                                nextLabel,
                                nextKind,
                                Buffer.from(encrypted.ciphertext, 'base64'),
                                encrypted.nonce,
                                encrypted.tag,
                                now,
                                row.id,
                            );
                        this.addMetadataActivity(
                            row.note_id,
                            'secret_updated',
                            'Updated an encrypted secret block',
                        );
                    });
                    tx.immediate();
                } finally {
                    plainBuffer.fill(0);
                }
            } else {
                const tx = this.db.transaction(() => {
                    this.db
                        .prepare(
                            `UPDATE note_secret_blocks
                             SET label = ?, kind = ?, updated_at = ?
                             WHERE id = ? AND deleted_at IS NULL`,
                        )
                        .run(nextLabel, nextKind, now, row.id);
                    this.addMetadataActivity(
                        row.note_id,
                        'secret_updated',
                        'Updated an encrypted secret block',
                    );
                });
                tx.immediate();
            }

            return {
                id: row.id,
                noteId: row.note_id,
                label: nextLabel,
                kind: nextKind,
                createdAt: row.created_at,
                updatedAt: now,
            };
        } finally {
            key.fill(0);
        }
    }

    async copyToClipboard(
        blockId: string,
        options?: { clearAfterSeconds?: number },
    ): Promise<SecretCopyResult> {
        if (!this.clipboard) {
            throw new Error('Clipboard service is unavailable.');
        }
        const revealed = this.reveal(blockId);
        const clearAfterSeconds =
            options?.clearAfterSeconds !== undefined && options.clearAfterSeconds > 0
                ? options.clearAfterSeconds
                : DEFAULT_CLIPBOARD_CLEAR_SECONDS;
        const hash = sha256Hex(revealed.plaintext);
        await Promise.resolve(this.clipboard.writeText(revealed.plaintext));
        this.scheduleClipboardClear(hash, clearAfterSeconds);
        return {
            copied: true,
            clearAfterSeconds,
            disclaimer: CLIPBOARD_DISCLAIMER,
        };
    }

    softDelete(blockId: string): void {
        const key = this.vault.copyEncryptionKey();
        key.fill(0);
        const row = this.loadRow(blockId);
        const now = nowIso();
        const tx = this.db.transaction(() => {
            const result = this.db
                .prepare(
                    'UPDATE note_secret_blocks SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL',
                )
                .run(now, now, row.id);
            if (result.changes === 0) {
                throw new Error('Encrypted secret block not found.');
            }
            this.addMetadataActivity(row.note_id, 'secret_removed', 'Removed an encrypted secret block');
        });
        tx.immediate();
    }

    renderMarkdownWithUnlockedSecrets(noteId: string, markdown: string): string {
        const key = this.vault.copyEncryptionKey();
        try {
            this.assertActiveNote(noteId);
            const formatBlock = (secretId: string): string => {
                const row = this.loadRow(secretId);
                if (row.note_id !== noteId) {
                    throw new Error('Secret block does not belong to this note.');
                }
                const plaintext = this.decryptRow(key, row);
                const fence = fenceForPlaintext(plaintext);
                return `> **Secret: ${row.label} (${row.kind})**\n\n${fence}text\n${plaintext}\n${fence}`;
            };
            return markdown
                .replace(SECRET_MD_LINK_RE, (_full, _kind, secretId: string) => formatBlock(secretId))
                .replace(SECRET_HTML_NODE_RE, (full) => {
                    const idMatch = SECRET_ID_ATTR_RE.exec(full);
                    return idMatch?.[1] ? formatBlock(idMatch[1]) : '[Encrypted Secret Block]';
                });
        } finally {
            key.fill(0);
        }
    }

    private clearClipboardIfMatching(expectedSha256: string): void {
        if (!this.clipboard) return;
        const clip = this.clipboard;
        try {
            const currentOrPromise = clip.readText();
            if (typeof currentOrPromise === 'string') {
                if (sha256Hex(currentOrPromise) === expectedSha256) {
                    void Promise.resolve(clip.writeText('')).catch(() => undefined);
                }
                return;
            }
            void currentOrPromise
                .then((current) => {
                    if (sha256Hex(current) === expectedSha256) {
                        return clip.writeText('');
                    }
                    return undefined;
                })
                .catch(() => undefined);
        } catch {
            /* Best-effort clipboard wipe. */
        }
    }

    onVaultLocked(): void {
        if (this.clipboardTimer) {
            clearTimeout(this.clipboardTimer);
            this.clipboardTimer = null;
        }
        const hash = this.pendingClipboardHash;
        this.pendingClipboardHash = null;
        if (hash) {
            this.clearClipboardIfMatching(hash);
        }
    }

    dispose(): void {
        if (this.clipboardTimer) {
            clearTimeout(this.clipboardTimer);
            this.clipboardTimer = null;
        }
        this.pendingClipboardHash = null;
    }

    private scheduleClipboardClear(expectedSha256: string, clearAfterSeconds: number): void {
        if (this.clipboardTimer) {
            clearTimeout(this.clipboardTimer);
            this.clipboardTimer = null;
        }
        this.pendingClipboardHash = expectedSha256;
        const timer = setTimeout(() => {
            this.clipboardTimer = null;
            const hashToCheck = this.pendingClipboardHash;
            this.pendingClipboardHash = null;
            if (!hashToCheck) return;
            this.clearClipboardIfMatching(hashToCheck);
        }, clearAfterSeconds * 1000);
        timer.unref?.();
        this.clipboardTimer = timer;
    }
}
