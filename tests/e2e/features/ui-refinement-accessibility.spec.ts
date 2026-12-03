import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect } from '../fixtures/app.fixture';
import { TestDataFactory } from '../helpers/test-data.factory';
import { chooseProject } from '../helpers/workspace-actions';

test('maintains zero horizontal overflow across viewports and supports compact drawer keyboard dismiss', async ({
    desktop,
}) => {
    const page = desktop.page;

    await page.setViewportSize({ width: 1280, height: 800 });
    for (const label of [
        'Overview',
        'Projects',
        'Notes',
        'Tasks',
        'Documents',
        'Contacts',
        'Search',
        'Trash',
        'Settings',
    ]) {
        await page.getByRole('button', { name: label, exact: true }).click();
        await page.waitForTimeout(120);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `Desktop overflow on ${label}`).toBeLessThanOrEqual(1);
    }

    await page.setViewportSize({ width: 800, height: 700 });
    const toggle = page.getByRole('button', { name: 'Toggle navigation menu' });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await page.setViewportSize({ width: 480, height: 800 });
    for (const label of ['Overview', 'Tasks', 'Documents', 'Settings']) {
        await toggle.click();
        await page.getByRole('button', { name: label, exact: true }).click();
        await page.waitForTimeout(120);
        const mainBox = await page.locator('main').boundingBox();
        expect(mainBox?.x ?? 999, `Mobile main left offset on ${label}`).toBeLessThan(10);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect(overflow, `Mobile overflow on ${label}`).toBeLessThanOrEqual(1);
    }
});

test('supports keyboard node selection in Knowledge Graph and Documents shift-select plus filtered empty recovery', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const projectName = data.project('Graph A11y');
    const taskTitle = data.task('Verify graph keyboard focus');

    // Create a project and task via UI so Knowledge Graph renders connected nodes.
    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByRole('dialog').getByLabel('Project name').fill(projectName);
    await page.getByRole('dialog').getByRole('button', { name: 'Create project' }).click();
    await expect(page.getByText(projectName, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('button', { name: 'New task' }).click();
    const taskDialog = page.getByRole('dialog');
    await taskDialog.getByPlaceholder('What needs to be done?').fill(taskTitle);
    await chooseProject(page, projectName);
    await taskDialog.getByRole('button', { name: 'Create task' }).click();
    await expect(page.getByText(taskTitle, { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Projects', exact: true }).click();
    await page.getByRole('button', { name: projectName, exact: true }).click();
    await page.getByRole('tab', { name: 'Graph' }).click();

    const taskNode = page.getByRole('button', { name: `${taskTitle} (Tasks)` });
    await expect(taskNode).toBeVisible();
    await expect(taskNode).toHaveAttribute('tabindex', '0');
    await taskNode.focus();
    await page.keyboard.press('Enter');
    await expect(taskNode).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Open task' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Verify Documents filtered empty state & Shift+range selection across two imported files.
    const fixtureDirectory = join(desktop.profileDirectory, 'e2e-source-files');
    await mkdir(fixtureDirectory, { recursive: true });
    const fileA = join(fixtureDirectory, 'alpha-doc.md');
    const fileB = join(fixtureDirectory, 'beta-doc.md');
    await writeFile(fileA, '# Alpha doc\n', 'utf8');
    await writeFile(fileB, '# Beta doc\n', 'utf8');

    await page.getByRole('button', { name: 'Documents', exact: true }).click();
    for (const filePath of [fileA, fileB]) {
        await desktop.application.evaluate(({ dialog }, selectedPath) => {
            Object.defineProperty(dialog, 'showOpenDialog', {
                configurable: true,
                writable: true,
                value: async () => ({ canceled: false, filePaths: [selectedPath] }),
            });
        }, filePath);
        await page.getByRole('button', { name: 'Import document' }).click();
    }

    await expect(page.getByRole('button', { name: 'alpha-doc', exact: true })).toBeVisible({
        timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'beta-doc', exact: true })).toBeVisible({
        timeout: 15_000,
    });

    const firstCheckbox = page.getByRole('checkbox', { name: 'Select document beta-doc' });
    const secondCheckbox = page.getByRole('checkbox', { name: 'Select document alpha-doc' });
    await firstCheckbox.click();
    await secondCheckbox.click({ modifiers: ['Shift'] });
    await expect(page.getByRole('region', { name: 'Bulk actions' })).toContainText('2 selected');
    await page.getByRole('button', { name: 'Clear selection' }).click();

    const docFilter = page.getByRole('textbox', { name: 'Filter documents by title or filename' });
    await docFilter.fill('nonexistent-doc-query');
    await expect(page.getByText('No matching documents')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByRole('button', { name: 'alpha-doc', exact: true })).toBeVisible();
});
