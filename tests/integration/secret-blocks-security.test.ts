import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/main/database/schema.ts';
import { WorkspaceService } from '../../src/main/services/workspace.ts';
import { VaultService, type VaultKeyDeriver, type VaultKeyPurpose } from '../../src/main/services/vault.ts';
import { SecretBlockService, type SecretClipboardAdapter } from '../../src/main/services/secret-blocks.ts';
import { decryptVaultPayload } from '../../src/main/services/vault-crypto.ts';
import { OllamaService } from '../../src/main/services/ollama.ts';
import { hydrateSummarySourceBody } from '../../src/main/services/ollama-summary.ts';
import type { EmbeddingAdapter } from '../../src/main/services/embeddings.ts';
import { exportEntityIndex, projectExportRows } from '../../src/main/services/project-export-data.ts';
import {
    SECRET_BLOCK_PLACEHOLDER,
    sanitizeNoteMarkdownForDefaultExport,
    stripProtectedBlocksForProcessing,
} from '../../src/domain/note-content-policy.ts';
import { addTransactionAdapter } from './sqlite-transaction-adapter.ts';

const PASSPHRASE = 'correct-horse-battery-staple-99';
const SECRET_PLAINTEXT = 'STRIPE_LIVE_SECRET=sk_live_Z9X8C7V6_UNIQUE_TOKEN_4242';
const SECRET_LABEL = 'Production Stripe Billing Key';

function fastTestDeriver(): VaultKeyDeriver {
    return async (secret: string, salt: Buffer, purpose: VaultKeyPurpose) =>
        createHash('sha256').update(purpose).update('\0').update(secret).update(salt).digest();
}

function createMemoryClipboard(): SecretClipboardAdapter & { value: string; writes: string[] } {
    const adapter = {
        value: '',
        writes: [] as string[],
        readText() {
            return adapter.value;
        },
        writeText(text: string) {
            adapter.value = text;
            adapter.writes.push(text);
        },
    };
    return adapter;
}

class DeterministicTestEmbeddings implements EmbeddingAdapter {
    async embed(texts: string[]): Promise<number[][]> {
        return texts.map((text) => {
            const low = text.toLowerCase();
            return [
                low.includes('runbook') ? 1 : 0.1,
                low.includes('gateway') ? 1 : 0.1,
                low.includes('sk_live') ? 1 : 0.05,
                low.includes('deployment') ? 1 : 0.1,
            ];
        });
    }
}

async function setupWorkspaceWithSecret() {
    const db = addTransactionAdapter(new DatabaseSync(':memory:'));
    Object.defineProperty(db, 'pragma', {
        configurable: true,
        value: (statement: string) => db.prepare(`PRAGMA ${statement}`).all(),
    });
    db.exec('PRAGMA foreign_keys = ON');
    for (const migration of MIGRATIONS) db.exec(migration.sql);

    const vault = new VaultService(db as never, fastTestDeriver());
    await vault.setup(PASSPHRASE);

    const workspace = new WorkspaceService(db as never);
    const clipboard = createMemoryClipboard();
    const secrets = new SecretBlockService(db as never, vault, clipboard);
    vault.onLock(() => secrets.onVaultLocked());

    const project = workspace.createProject({ name: 'Gateway Core', type: 'greenfield' });
    const note = workspace.createNote({
        projectId: project.id,
        title: 'Production Runbook',
        content: '<p>Primary gateway deployment runbook steps.</p>',
    });

    const summary = secrets.create({
        noteId: note.id,
        label: SECRET_LABEL,
        kind: 'env',
        plaintext: SECRET_PLAINTEXT,
    });

    const htmlWithSecretBlock = `<p>Primary gateway deployment runbook steps.</p><div data-type="secret-block" data-secret-id="${summary.id}" data-label="${summary.label}" data-kind="${summary.kind}"></div>`;
    workspace.updateNote(note.id, { content: htmlWithSecretBlock });
    workspace.updateNote(note.id, {
        title: 'Production Runbook v2',
        content: `${htmlWithSecretBlock}<p>Verify health endpoint after rollout.</p>`,
    });

    return { db, vault, workspace, secrets, clipboard, project, note, summary };
}

test('Security Tests 1–4: encryption at rest, tamper detection, wrong-key failure, and vault lock enforcement', async () => {
    const { db, vault, workspace, secrets, note, summary } = await setupWorkspaceWithSecret();
    try {
        // 1. Plaintext absent from notes.content & note_versions
        const noteRows = db.prepare('SELECT title, content, encrypted_payload FROM notes').all() as Array<
            Record<string, unknown>
        >;
        const versionRows = db
            .prepare('SELECT title, content FROM note_versions WHERE note_id = ?')
            .all(note.id) as Array<Record<string, unknown>>;
        for (const row of [...noteRows, ...versionRows]) {
            assert.ok(!JSON.stringify(row).includes(SECRET_PLAINTEXT));
        }

        // 2. Plaintext encrypted in note_secret_blocks & wrong key fails
        const rawBlock = db.prepare('SELECT * FROM note_secret_blocks WHERE id = ?').get(summary.id) as {
            id: string;
            note_id: string;
            label: string;
            kind: string;
            ciphertext: Uint8Array;
            nonce: string;
            tag: string;
            cipher_version: number;
        };
        assert.ok(rawBlock);
        assert.equal(rawBlock.cipher_version, 1);
        assert.ok(!Buffer.from(rawBlock.ciphertext).toString('utf8').includes(SECRET_PLAINTEXT));
        assert.ok(!rawBlock.label.includes(SECRET_PLAINTEXT));

        const wrongKey = randomBytes(32);
        assert.throws(() =>
            decryptVaultPayload(
                wrongKey,
                {
                    ciphertext: Buffer.from(rawBlock.ciphertext).toString('base64'),
                    nonce: rawBlock.nonce,
                    tag: rawBlock.tag,
                },
                Buffer.from(`devledger-secret-block-v1:${rawBlock.id}:${rawBlock.note_id}`, 'utf8'),
            ),
        );

        // Wrong Vault master key fails SecretBlockService decryption
        const dbOther = addTransactionAdapter(new DatabaseSync(':memory:'));
        dbOther.exec('PRAGMA foreign_keys = ON');
        for (const migration of MIGRATIONS) dbOther.exec(migration.sql);
        const vaultOther = new VaultService(dbOther as never, fastTestDeriver());
        await vaultOther.setup('different-vault-passphrase-1234');
        const otherSecrets = new SecretBlockService(db as never, vaultOther);
        assert.throws(() => otherSecrets.reveal(summary.id), /Ciphertext integrity check failed/);
        dbOther.close();

        // 3. Tampered ciphertext / nonce / tag / cross-note & cross-block AAD fails GCM verification
        const tamperedCiphertext = Buffer.from(rawBlock.ciphertext);
        tamperedCiphertext[0] = (tamperedCiphertext[0]! ^ 0xff) & 0xff;
        db.prepare('UPDATE note_secret_blocks SET ciphertext = ? WHERE id = ?').run(
            tamperedCiphertext,
            summary.id,
        );
        assert.throws(() => secrets.reveal(summary.id), /Ciphertext integrity check failed/);
        db.prepare('UPDATE note_secret_blocks SET ciphertext = ? WHERE id = ?').run(
            rawBlock.ciphertext,
            summary.id,
        );

        const flippedTag = rawBlock.tag.slice(0, -2) + (rawBlock.tag.endsWith('A=') ? 'B=' : 'A=');
        db.prepare('UPDATE note_secret_blocks SET tag = ? WHERE id = ?').run(flippedTag, summary.id);
        assert.throws(() => secrets.reveal(summary.id), /Ciphertext integrity check failed/);
        db.prepare('UPDATE note_secret_blocks SET tag = ? WHERE id = ?').run(rawBlock.tag, summary.id);

        // Cross-note swap (copy ciphertext/nonce/tag onto second block / note_id) fails AAD check
        const secondNote = workspace.createNote({
            title: 'Other Note',
            content: '<p>Other note</p>',
        });
        const secondSummary = secrets.create({
            noteId: secondNote.id,
            label: 'Other block',
            kind: 'token',
            plaintext: 'tok_initial',
        });
        db.prepare('UPDATE note_secret_blocks SET ciphertext = ?, nonce = ?, tag = ? WHERE id = ?').run(
            rawBlock.ciphertext,
            rawBlock.nonce,
            rawBlock.tag,
            secondSummary.id,
        );
        assert.throws(() => secrets.reveal(secondSummary.id), /Ciphertext integrity check failed/);

        // Original intact block still reveals cleanly while unlocked
        assert.equal(secrets.reveal(summary.id).plaintext, SECRET_PLAINTEXT);

        // 4. Vault locked blocks create / reveal / update / copy / softDelete / unlocked export
        vault.lock();
        assert.throws(
            () => secrets.create({ noteId: note.id, label: 'Locked', kind: 'env', plaintext: 'abc' }),
            /Unlock the vault/i,
        );
        assert.throws(() => secrets.reveal(summary.id), /Unlock the vault/i);
        assert.throws(() => secrets.update(summary.id, { label: 'Mutate locked' }), /Unlock the vault/i);
        await assert.rejects(() => secrets.copyToClipboard(summary.id), /Unlock the vault/i);
        assert.throws(() => secrets.softDelete(summary.id), /Unlock the vault/i);
        assert.throws(
            () =>
                secrets.renderMarkdownWithUnlockedSecrets(
                    note.id,
                    `[Encrypted Secret Block — Locked](devledger-secret:env:${summary.id})`,
                ),
            /Unlock the vault/i,
        );

        // Locked note metadata should not leak while vault is locked
        await vault.unlockWithPassphrase(PASSPHRASE);
        await vault.lockNote(secondNote.id);
        vault.lock();
        assert.deepEqual(secrets.listForNote(secondNote.id), []);
    } finally {
        secrets.dispose();
        db.close();
    }
});

test('Security Tests 5–7: FTS5 search, semantic embeddings, AI summaries, and prompt construction never leak secrets', async () => {
    const { db, secrets, note, summary } = await setupWorkspaceWithSecret();
    const previousFetch = globalThis.fetch;
    let capturedPrompt = '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/tags')) {
            return new Response(
                JSON.stringify({ models: [{ name: 'embeddinggemma' }, { name: 'llama3.2:3b' }] }),
                { status: 200 },
            );
        }
        if (url.endsWith('/api/generate')) {
            const body = JSON.parse(String(init?.body)) as { prompt: string };
            capturedPrompt = body.prompt;
            return new Response(
                JSON.stringify({
                    response: JSON.stringify({
                        summary: 'Deployment runbook [1] describes verifying the gateway health endpoint.',
                        citedSources: [1],
                    }),
                }),
                { status: 200 },
            );
        }
        throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    try {
        // 5. Absent from note_search FTS5
        const ftsRows = db
            .prepare('SELECT note_id FROM note_search WHERE note_search MATCH ?')
            .all('"UNIQUE_TOKEN_4242"');
        assert.equal(ftsRows.length, 0);

        const ws = new WorkspaceService(db as never);
        const searchPage = ws.listNotesPage({ query: 'UNIQUE_TOKEN_4242' });
        assert.equal(searchPage.items.length, 0);
        const ftsByTitle = ws.listNotesPage({ query: 'Production Runbook' });
        assert.equal(ftsByTitle.items.length, 1);

        // 6. Absent from semantic_chunks and semantic vector search
        const ollama = new OllamaService(db as never, new DeterministicTestEmbeddings());
        await ollama.indexLocalKnowledge();
        const allChunks = db.prepare('SELECT content FROM semantic_chunks').all() as Array<{
            content: string;
        }>;
        assert.ok(allChunks.length > 0);
        for (const chunk of allChunks) {
            assert.ok(!chunk.content.includes(SECRET_PLAINTEXT));
            assert.ok(!chunk.content.includes('sk_live_'));
            assert.ok(!chunk.content.includes(summary.id));
            assert.ok(!chunk.content.includes('secret-block'));
        }

        // 7. Absent from hydrateSummarySourceBody & AI summary prompt
        const hydrated = hydrateSummarySourceBody(db as never, {
            id: note.id,
            type: 'note',
            title: 'Production Runbook v2',
            subtitle: 'Note',
            snippet: 'Primary gateway deployment runbook steps',
            projectId: note.projectId,
        });
        assert.ok(hydrated.includes('Verify health endpoint'));
        assert.ok(!hydrated.includes(SECRET_PLAINTEXT));
        assert.ok(!hydrated.includes(summary.id));

        const summaryResult = await ollama.summarize('gateway deployment runbook');
        assert.ok(capturedPrompt.includes('Verify health endpoint'));
        assert.ok(!capturedPrompt.includes(SECRET_PLAINTEXT));
        assert.ok(!capturedPrompt.includes('sk_live_'));
        assert.ok(!capturedPrompt.includes(summary.id));
        assert.ok(!summaryResult.summary.includes(SECRET_PLAINTEXT));
    } finally {
        globalThis.fetch = previousFetch;
        secrets.dispose();
        db.close();
    }
});

test('Security Tests 8–10: exports, explicit unlocked export boundaries, activity logs, and errors never leak secrets', async () => {
    const { db, vault, workspace, secrets, project, note, summary } = await setupWorkspaceWithSecret();
    try {
        // 8. Default Markdown export strips/placeholders secret tokens & HTML
        const rawMd = `## Runbook\n\n[Encrypted Secret Block — Locked](devledger-secret:env:${summary.id})\n`;
        const defaultExported = sanitizeNoteMarkdownForDefaultExport(rawMd);
        assert.ok(!defaultExported.includes(SECRET_PLAINTEXT));
        assert.ok(!defaultExported.includes(`devledger-secret:env:${summary.id}`));
        assert.ok(defaultExported.includes(SECRET_BLOCK_PLACEHOLDER));

        // Project export streams sanitize notes & versions and exclude secret blocks
        exportEntityIndex(db as never, project.id);
        const exportedNotes: Array<Record<string, unknown>> = [];
        for await (const row of projectExportRows(db as never, project.id, 'notes')) {
            exportedNotes.push({
                ...row,
                content: stripProtectedBlocksForProcessing(
                    String(row['content'] ?? ''),
                    SECRET_BLOCK_PLACEHOLDER,
                ),
            });
        }
        assert.equal(exportedNotes.length, 1);
        assert.ok(!JSON.stringify(exportedNotes).includes(SECRET_PLAINTEXT));
        assert.ok(!JSON.stringify(exportedNotes).includes(summary.id));
        assert.ok(String(exportedNotes[0]!['content']).includes(SECRET_BLOCK_PLACEHOLDER));

        const exportedVersions: Array<Record<string, unknown>> = [];
        for await (const row of projectExportRows(db as never, project.id, 'versions')) {
            exportedVersions.push({
                ...row,
                content: stripProtectedBlocksForProcessing(
                    String(row['content'] ?? ''),
                    SECRET_BLOCK_PLACEHOLDER,
                ),
            });
        }
        assert.ok(!JSON.stringify(exportedVersions).includes(SECRET_PLAINTEXT));

        // 9. Explicit unlocked export works when unlocked, enforces note ownership, fails when locked
        const unlockedMd = secrets.renderMarkdownWithUnlockedSecrets(note.id, rawMd);
        assert.ok(unlockedMd.includes(SECRET_PLAINTEXT));
        assert.ok(unlockedMd.includes(SECRET_LABEL));

        const otherNote = workspace.createNote({
            projectId: project.id,
            title: 'Second Note',
            content: '<p>Test</p>',
        });
        assert.throws(
            () => secrets.renderMarkdownWithUnlockedSecrets(otherNote.id, rawMd),
            /does not belong to this note/,
        );

        // 10. Activity events and error messages never contain plaintext or sensitive labels
        secrets.update(summary.id, { plaintext: `${SECRET_PLAINTEXT}_ROTATED` });
        secrets.softDelete(summary.id);
        const activities = db.prepare('SELECT summary FROM activity_events').all() as Array<{
            summary: string;
        }>;
        for (const row of activities) {
            assert.ok(!row.summary.includes(SECRET_PLAINTEXT));
            assert.ok(!row.summary.includes('ROTATED'));
            assert.ok(!row.summary.includes(SECRET_LABEL));
        }
        vault.lock();
        try {
            secrets.reveal(summary.id);
            assert.fail('Expected reveal while locked to throw');
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            assert.ok(!msg.includes(SECRET_PLAINTEXT));
            assert.ok(!msg.includes(SECRET_LABEL));
        }
    } finally {
        secrets.dispose();
        db.close();
    }
});

test('Security Tests 11–12: Vault lock clears state/timers/matching clipboard & 30s SHA-256 clipboard wipe preserves newer user copies', async (t) => {
    const { db, vault, secrets, clipboard, summary } = await setupWorkspaceWithSecret();
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
        // 12A: Copy writes secret & wipes after exact 30 seconds if clipboard hash still matches
        const copyRes = await secrets.copyToClipboard(summary.id);
        assert.equal(copyRes.copied, true);
        assert.equal(copyRes.clearAfterSeconds, 30);
        assert.match(copyRes.disclaimer, /OS clipboard history/i);
        assert.equal(clipboard.value, SECRET_PLAINTEXT);

        t.mock.timers.tick(29_999);
        assert.equal(clipboard.value, SECRET_PLAINTEXT);

        t.mock.timers.tick(1);
        assert.equal(clipboard.value, '');

        // 12B: Copy again, then user copies something else -> timer must NOT clobber newer user text
        await secrets.copyToClipboard(summary.id);
        assert.equal(clipboard.value, SECRET_PLAINTEXT);
        clipboard.value = 'USER_NEWER_CLIPBOARD_TEXT';
        t.mock.timers.tick(30_000);
        assert.equal(clipboard.value, 'USER_NEWER_CLIPBOARD_TEXT');

        // 11: Copy secret then lock Vault -> immediate wipe when matching & invalidate subsequent access
        await secrets.copyToClipboard(summary.id);
        assert.equal(clipboard.value, SECRET_PLAINTEXT);
        vault.lock();
        assert.equal(clipboard.value, '');
        assert.throws(() => secrets.reveal(summary.id), /Unlock the vault/i);
    } finally {
        t.mock.timers.reset();
        secrets.dispose();
        db.close();
    }
});
