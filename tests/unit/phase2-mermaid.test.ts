import test from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_MERMAID_BYTES,
    MAX_MERMAID_LINES,
    formatMermaidRenderError,
    sanitizeMermaidSvg,
    validateMermaidSource,
} from '../../src/renderer/features/notes/mermaid-sanitizer.ts';

test('validateMermaidSource enforces non-empty, line count, and byte budget bounds', () => {
    assert.ok(validateMermaidSource('   \n  ')?.includes('empty'));
    assert.equal(validateMermaidSource('flowchart TD\n    A --> B'), null);

    const tooManyLines = Array.from({ length: MAX_MERMAID_LINES + 1 }, (_, i) => `A${i}-->B${i}`).join('\n');
    assert.ok(validateMermaidSource(tooManyLines)?.includes(`${MAX_MERMAID_LINES} lines`));

    const oversized = `flowchart TD\n    A[${'x'.repeat(MAX_MERMAID_BYTES)}] --> B`;
    assert.ok(validateMermaidSource(oversized)?.includes('50 KB'));
});

test('sanitizeMermaidSvg strips script, foreignObject, and inline event handlers while keeping diagram SVG', () => {
    const hostile =
        '<svg viewBox="0 0 100 100" onload="alert(1)"><script>alert(2)</script><foreignObject><div>xss</div></foreignObject><path d="M0 0 L10 10" onclick="steal()" /></svg>';
    const sanitized = sanitizeMermaidSvg(hostile);
    assert.ok(!sanitized.includes('<script'));
    assert.ok(!sanitized.includes('foreignObject'));
    assert.ok(!sanitized.includes('onload'));
    assert.ok(!sanitized.includes('onclick'));
    assert.ok(sanitized.includes('<path'));
});

test('formatMermaidRenderError returns concise syntax message', () => {
    const formatted = formatMermaidRenderError(
        new Error('Syntax error on line 3\nExpected ARROW\nstack line 1\nstack line 2'),
    );
    assert.ok(formatted.includes('Syntax error on line 3'));
    assert.ok(!formatted.includes('stack line 2'));
});
