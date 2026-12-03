import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

function readSource(relativePath: string): string {
    return readFileSync(resolve(process.cwd(), relativePath), 'utf8');
}

test('globals.css places layout component rules inside @layer components and preserves base focus rings', () => {
    const css = readSource('src/renderer/styles/globals.css');
    assert.match(css, /@layer base\s*\{[\s\S]*:focus-visible/);
    assert.match(css, /@layer components\s*\{[\s\S]*\.workspace-main\b/);
    assert.match(css, /@layer components\s*\{[\s\S]*\.workspace-page\b/);
    assert.match(css, /\.page-trash\s*\{/);
});

test('shared dialog, sheet, and alert primitives expose consistent semantic structure', () => {
    const dialog = readSource('src/renderer/components/ui/dialog.tsx');
    const sheet = readSource('src/renderer/components/ui/sheet.tsx');
    const alert = readSource('src/renderer/components/ui/alert.tsx');

    assert.match(dialog, /export function DialogFooter/);
    assert.match(dialog, /data-slot="dialog-header"/);
    assert.match(sheet, /function SheetHeader[\s\S]*pr-8/);
    assert.match(alert, /success:/);
});

test('ProjectKnowledgeGraph uses semantic tokens and exposes keyboard-accessible SVG graph nodes', () => {
    const graph = readSource('src/renderer/features/projects/ProjectKnowledgeGraph.tsx');
    assert.doesNotMatch(graph, /#[0-9a-fA-F]{6}/);
    assert.doesNotMatch(graph, /amber-500/);
    assert.match(graph, /var\(--primary\)/);
    assert.match(graph, /var\(--info\)/);
    assert.match(graph, /role="button"/);
    assert.match(graph, /tabIndex=\{0\}/);
    assert.match(graph, /aria-pressed=\{isSelected\}/);
    assert.match(graph, /onKeyDown=\{/);
});

test('note extensions and views use semantic design tokens instead of raw palette utilities', () => {
    for (const file of [
        'src/renderer/features/notes/CalloutNodeView.tsx',
        'src/renderer/features/notes/SmartDateChipView.tsx',
        'src/renderer/features/notes/SmartDateInsert.tsx',
        'src/renderer/features/notes/SecretBlockView.tsx',
        'src/renderer/features/notes/TaskItemNodeView.tsx',
        'src/renderer/features/notes/NoteToTaskDialog.tsx',
    ]) {
        const source = readSource(file);
        assert.doesNotMatch(source, /\b(sky|emerald|amber|rose)-\d{3}\b/, `${file} must use semantic tokens`);
    }
});

test('session, bulk bar, trash dialog, and settings navigation avoid redundant fetches and stale banners', () => {
    const bulkBar = readSource('src/renderer/components/shared/BulkActionBar.tsx');
    assert.match(bulkBar, /useEffect\([\s\S]*\[hasSelection\]\);/);
    assert.doesNotMatch(bulkBar, /\[selectedIds\.length,\s*targetTagId\]/);

    const trashPage = readSource('src/renderer/features/trash/TrashPage.tsx');
    assert.match(trashPage, /\[restoreConflictItem\]\);/);
    assert.doesNotMatch(trashPage, /\[restoreConflictItem,\s*targetProjectId\]/);

    const session = readSource('src/renderer/app/useWorkspaceSession.ts');
    assert.match(session, /skipSummaryFetch:\s*true/);

    const settings = readSource('src/renderer/features/settings/SettingsPage.tsx');
    assert.match(settings, /setSection\(id\);\s*setError\(''\);\s*setMessage\(''\);/);

    const notesPage = readSource('src/renderer/features/notes/NotesPage.tsx');
    assert.ok(notesPage.split('\n').length <= 900, 'NotesPage.tsx must stay within 900 lines');
});
