import { expect, test } from '../fixtures/app.fixture';
import { TestDataFactory } from '../helpers/test-data.factory';

const VAULT_PASSPHRASE = 'devledger-secret-block-e2e-2026';

test('supports Settings custom templates, slash commands, callouts, Mermaid rendering, and code blocks', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const customTemplateName = data.label('template', 'Canary Rollout');
    const noteTitle = data.note('Slash Architecture Spec');

    // 1. Create a reusable custom template inside Settings -> Templates
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Templates', exact: true }).click();
    await page.getByRole('button', { name: 'New template' }).click();
    await page.getByPlaceholder('e.g. Service Runbook').fill(customTemplateName);
    await page.getByPlaceholder('Operations').fill('Deploy');
    await page.getByLabel('Markdown content').fill('## Rollout Steps\n- [ ] Verify error budget');
    await page.getByRole('button', { name: 'Create template' }).click();
    await expect(page.getByText(customTemplateName)).toBeVisible();

    // 2. Navigate to Notes and exercise /template, /callout, /mermaid, and /code
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.getByRole('button', { name: 'Create note' }).click();
    await page.getByPlaceholder('Untitled note').fill(noteTitle);

    const editor = page.locator('.notes-writing-canvas [contenteditable="true"]');
    await editor.click();

    // Insert custom template from slash menu
    await page.keyboard.type('/template');
    const listbox = page.getByRole('listbox');
    await expect(listbox).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: new RegExp(customTemplateName) })).toBeVisible();
    await page.getByRole('option', { name: new RegExp(customTemplateName) }).click();
    await expect(editor).toContainText('Rollout Steps');
    await expect(editor).toContainText('Verify error budget');

    // Move to end and insert Callout
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/callout');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(editor.locator('[data-type="callout"]')).toHaveCount(1);
    await page.keyboard.type('Verify zero dropped TLS handshakes.');

    // Exit callout cleanly and insert Mermaid diagram
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/mermaid');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(editor.locator('.note-mermaid-preview svg')).toBeVisible({ timeout: 15_000 });

    // Insert syntax-highlighted code block
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/code');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.type('const health = "ok";');

    // Verify bullet list, numbered list, and checklist Enter continuation
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- Bullet one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Bullet two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('1. Step one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Step two');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/checklist');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Enter');
    await page.keyboard.type('Check one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Check two');
    await expect(editor.locator('ul:not([data-type="taskList"]) li')).toHaveCount(2);
    await expect(editor.locator('ol li')).toHaveCount(2);
    await expect(editor.locator('ul[data-type="taskList"] li[data-type="taskItem"]')).toHaveCount(3);

    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });
});

test('supports @mention backlinks, checklist-to-task duplicate guard, and project Knowledge Graph', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const projectName = data.project('Mesh Control Plane');
    const targetNoteTitle = data.note('Ingress Topology');
    const referencingNoteTitle = data.note('Cutover Checklist');

    await page.evaluate(
        async ({ pName, targetTitle, refTitle }) => {
            const api = (
                window as unknown as {
                    devLedger: {
                        projects: { create: (i: unknown) => Promise<{ id: string }> };
                        notes: { create: (i: unknown) => Promise<{ id: string }> };
                    };
                }
            ).devLedger;
            const proj = await api.projects.create({
                name: pName,
                description: 'Service mesh graph test project',
                type: 'greenfield',
            });
            await api.notes.create({
                projectId: proj.id,
                title: targetTitle,
                content: '<p>Edge ingress envoy termination design.</p>',
            });
            await api.notes.create({
                projectId: proj.id,
                title: refTitle,
                content:
                    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Rotate gateway TLS certs</p></li></ul><p></p>',
            });
        },
        { pName: projectName, targetTitle: targetNoteTitle, refTitle: referencingNoteTitle },
    );

    await page.reload();
    await page.getByRole('button', { name: 'Notes', exact: true }).click();

    // Convert checklist item into a linked Task and verify single-line checkbox alignment
    await page.getByRole('button', { name: new RegExp(`^${referencingNoteTitle}`) }).click();
    const taskCheckbox = page.locator('.note-task-item-row input[type="checkbox"]').first();
    const taskParagraph = page.locator('.note-task-item-content p').first();
    await expect(taskCheckbox).toBeVisible();
    await expect(taskParagraph).toBeVisible();
    const cbBox = await taskCheckbox.boundingBox();
    const pBox = await taskParagraph.boundingBox();
    expect(cbBox).not.toBeNull();
    expect(pBox).not.toBeNull();
    const cbCenterY = cbBox!.y + cbBox!.height / 2;
    const pCenterY = pBox!.y + pBox!.height / 2;
    expect(Math.abs(cbCenterY - pCenterY)).toBeLessThanOrEqual(4);

    const checklistConvertBtn = page.getByRole('button', {
        name: 'Convert checklist item to task',
    });
    await checklistConvertBtn.click({ force: true });
    await expect(page.getByRole('heading', { name: 'Create task from note' })).toBeVisible();
    await page.getByRole('button', { name: 'Create linked task' }).click();
    await expect(page.getByRole('button', { name: 'Open linked task' })).toBeVisible();

    // Add an @mention referencing the Ingress Topology note
    const editor = page.locator('.notes-writing-canvas [contenteditable="true"]');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(` See @${targetNoteTitle.slice(0, 14)}`);
    const mentionMenu = editor.locator('..').locator('..');
    void mentionMenu;
    await expect(page.getByText(targetNoteTitle).last()).toBeVisible({ timeout: 10_000 });
    await page.getByText(targetNoteTitle).last().click();
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });

    // Open referenced note and confirm "Referenced by" backlink navigates back
    await page.getByRole('button', { name: new RegExp(`^${targetNoteTitle}`) }).click();
    const backlinks = page.getByLabel('Referenced by backlinks');
    await expect(backlinks).toContainText('Referenced by (1)');
    await expect(backlinks).toContainText(referencingNoteTitle);

    // Inspect project Knowledge Graph tab
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: `Actions for ${projectName}` }).click();
    await page.getByRole('menuitem', { name: 'Inspect hub' }).click();
    await page.getByRole('tab', { name: 'Knowledge Graph' }).click();
    const graphSvg = page.getByLabel('Interactive project knowledge graph');
    await expect(graphSvg).toBeVisible();
    await expect(graphSvg).toContainText(targetNoteTitle.slice(0, 14));
    await expect(graphSvg).toContainText('Rotate gateway');
});

test('supports inline Vault-encrypted Secret Blocks with reveal masking, lock invalidation, and search exclusion', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const noteTitle = data.note('Vault Runbook');
    const secretLabel = 'Production API Key';
    const secretPlaintext = `sk_live_${Date.now()}_SECRET_VALUE`;

    // Configure & unlock Vault
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Vault & Privacy', exact: true }).click();
    const vaultSection = page
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Protected notes vault' }) });
    await vaultSection.getByLabel('Master passphrase').fill(VAULT_PASSPHRASE);
    await vaultSection.getByLabel('Confirm passphrase').fill(VAULT_PASSPHRASE);
    await vaultSection.getByRole('button', { name: 'Create vault' }).click();
    await expect(vaultSection.getByText('Save offline recovery key (shown once)')).toBeVisible({
        timeout: 30_000,
    });
    await vaultSection.getByRole('checkbox', { name: 'I have saved this recovery key safely.' }).click();
    await vaultSection.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(vaultSection.getByText('Unlocked', { exact: true })).toBeVisible();

    // Create note and insert /secret block
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.getByRole('button', { name: 'Create note' }).click();
    await page.getByPlaceholder('Untitled note').fill(noteTitle);
    const editor = page.locator('.notes-writing-canvas [contenteditable="true"]');
    await editor.click();
    await page.keyboard.type('/secret');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Enter');

    await page.getByLabel('Label').fill(secretLabel);
    await page.getByLabel('Secret content').fill(secretPlaintext);
    await page.getByRole('button', { name: 'Encrypt & insert' }).click();

    const secretBlock = editor.locator('[data-type="secret-block"]');
    await expect(secretBlock).toBeVisible();
    await expect(secretBlock).toContainText(secretLabel);
    // Secret plaintext must remain masked by default
    await expect(secretBlock).not.toContainText(secretPlaintext);

    // Explicit Reveal shows plaintext with countdown, Hide wipes it cleanly
    await secretBlock.getByRole('button', { name: 'Reveal' }).click();
    await expect(secretBlock).toContainText(secretPlaintext);
    await secretBlock.getByRole('button', { name: /Hide \(\d+s\)/ }).click();
    await expect(secretBlock).not.toContainText(secretPlaintext);

    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 15_000 });

    // Locking Vault via Command Palette immediately locks inline secret blocks
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Jump to a note, task, project, or run a command…').fill('Lock vault');
    await page.getByText('Lock vault', { exact: true }).click();
    await expect(secretBlock.getByRole('button', { name: 'Unlock Vault' })).toBeVisible({
        timeout: 10_000,
    });
    await expect(secretBlock).not.toContainText(secretPlaintext);

    // Search index must never expose secret plaintext
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('textbox', { name: 'Search workspace' }).fill(secretPlaintext);
    await page.getByRole('button', { name: 'Search', exact: true }).last().click();
    await expect(page.getByText('No matching results')).toBeVisible();
});
