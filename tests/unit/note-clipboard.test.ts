import assert from 'node:assert/strict';
import test from 'node:test';
import {
    sanitizeNoteMarkdownForClipboard,
    SECRET_BLOCK_PLACEHOLDER,
} from '../../src/domain/note-content-policy.ts';

test('sanitizeNoteMarkdownForClipboard preserves GFM formatting and external links', () => {
    const input = [
        '# Release Plan',
        '',
        'Check **bold**, *italic*, ~~old~~, `code`, and [Docs](https://example.com/docs?a=1).',
        '',
        '- [x] Ship API',
        '- [ ] Write changelog',
        '',
        '> [!NOTE]',
        '> Heads up before deploy.',
        '',
        '| Col A | Col B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '',
        '```ts',
        'const ok = true;',
        '```',
    ].join('\r\n');

    const output = sanitizeNoteMarkdownForClipboard(`\r\n\r\n${input}\r\n`);
    assert.equal(output, input.replace(/\r\n/g, '\n'));
});

test('sanitizeNoteMarkdownForClipboard unwraps internal mention and date links while keeping labels', () => {
    const input = [
        'Owner: [@Alice [QA\\]](devledger-contact:c-123) and [@Team \\\\ Ops](northstar-contact:c-456)',
        'Linked: [@API Spec](devledger-ref:note:n-789)',
        'Due: [Next Friday](devledger-date:2026-05-01?tz=UTC) / [May 2 [EOD\\]](northstar-date:2026-05-02)',
        'Keep: [Docs](https://example.com)',
    ].join('\n');

    assert.equal(
        sanitizeNoteMarkdownForClipboard(input),
        [
            'Owner: @Alice [QA] and @Team \\ Ops',
            'Linked: @API Spec',
            'Due: Next Friday / May 2 [EOD]',
            'Keep: [Docs](https://example.com)',
        ].join('\n'),
    );
});

test('sanitizeNoteMarkdownForClipboard masks encrypted secret blocks without leaking IDs', () => {
    const input = [
        'Before',
        '',
        '[Encrypted Secret Block — Locked](devledger-secret:token:sec-998877)',
        '',
        'After',
    ].join('\n');

    const output = sanitizeNoteMarkdownForClipboard(input);
    assert.equal(output, `Before\n\n${SECRET_BLOCK_PLACEHOLDER}\n\nAfter`);
    assert.doesNotMatch(output, /devledger-secret:/);
    assert.doesNotMatch(output, /sec-998877/);
});

test('sanitizeNoteMarkdownForClipboard handles empty strings and preserves inline spaces', () => {
    assert.equal(sanitizeNoteMarkdownForClipboard(''), '');
    assert.equal(sanitizeNoteMarkdownForClipboard('\n\n  hello  \n\n'), '  hello  ');
});
