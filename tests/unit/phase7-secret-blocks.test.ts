import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    sanitizeNoteMarkdownForDefaultExport,
    stripProtectedBlocksForProcessing,
} from '../../src/domain/note-content-policy.ts';

const root = process.cwd();

test('secret block content policy strips both HTML nodes and secret Markdown tokens', () => {
    const htmlSample =
        '<p>Deploy notes:</p><div data-type="secret-block" data-secret-id="sec-1" data-label="API Key" data-kind="token"></div><p>Afterwards check logs.</p>';
    const stripped = stripProtectedBlocksForProcessing(htmlSample);
    assert.ok(!stripped.includes('sec-1'));
    assert.ok(!stripped.includes('secret-block'));
    assert.ok(stripped.includes('Deploy notes:'));
    assert.ok(stripped.includes('Afterwards check logs.'));

    const mdSample = 'Before\n\n[Encrypted Secret Block — Locked](devledger-secret:env:sec-1)\n\nAfter';
    const safeExport = sanitizeNoteMarkdownForDefaultExport(mdSample);
    assert.ok(!safeExport.includes('devledger-secret:env:sec-1'));
    assert.ok(safeExport.includes('Encrypted Secret Block'));
    assert.ok(safeExport.includes('Before'));
    assert.ok(safeExport.includes('After'));
});

test('SecretBlockExtension and SecretBlockView uphold zero-plaintext DOM & lock-wipe contracts', () => {
    const ext = readFileSync(join(root, 'src/renderer/features/notes/secret-block-extension.ts'), 'utf8');
    assert.ok(ext.includes("data-type': 'secret-block'") || ext.includes("'data-type': 'secret-block'"));
    assert.doesNotMatch(ext, /'data-plaintext'|plaintext\s*:/);

    const view = readFileSync(join(root, 'src/renderer/features/notes/SecretBlockView.tsx'), 'utf8');
    assert.match(view, /setPlaintext\(null\)/);
    assert.match(view, /onAutoLock/);
    assert.match(view, /if \(!vaultStatus\.unlocked\)/);
    assert.match(view, /AUTO_MASK_SECONDS = 30/);
});
