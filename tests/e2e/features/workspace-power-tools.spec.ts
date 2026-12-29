import { expect, test } from '../fixtures/app.fixture';
import { TestDataFactory } from '../helpers/test-data.factory';

test('supports actionable Command Palette commands and Quick Capture Task mode switcher', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const projectName = data.project('CLI Platform');
    const taskTitle = data.task('Benchmark startup latency');
    const capturedTaskTitle = data.task('Quick captured E2E task');

    await page.evaluate(
        async ({ pName, tTitle }) => {
            const api = (
                window as unknown as {
                    devLedger: {
                        projects: { create: (i: unknown) => Promise<{ id: string }> };
                        tasks: { create: (i: unknown) => Promise<{ id: string }> };
                    };
                }
            ).devLedger;
            const proj = await api.projects.create({ name: pName, type: 'ongoing' });
            await api.tasks.create({ projectId: proj.id, title: tTitle, priority: 'high' });
        },
        { pName: projectName, tTitle: taskTitle },
    );
    await page.reload();

    // 1. Switch theme from Command Palette
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Jump to a note, task, project, or run a command…').fill('Switch theme');
    await page.getByText('Switch theme…', { exact: true }).click();
    await page.getByText('Dark mode', { exact: true }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    // Restore Light/System cleanly via Settings or Command Palette
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Jump to a note, task, project, or run a command…').fill('Switch theme');
    await page.getByText('Switch theme…', { exact: true }).click();
    await page.getByText('Light mode', { exact: true }).click();
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);

    // 2. Start active timer from Command Palette
    await page.keyboard.press('Control+k');
    await page.getByPlaceholder('Jump to a note, task, project, or run a command…').fill('Start timer');
    await page.getByText('Start timer…', { exact: true }).click();
    await page.getByRole('dialog').getByText(taskTitle).click();
    await expect(page.getByText(/1 running|Timer/)).toBeVisible({ timeout: 10_000 });

    // Stop timer cleanly on Tasks view
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('button', { name: `Stop timer for ${taskTitle}` }).click();

    // 3. Quick Capture Mode Switcher -> Task mode
    const capturePromise = desktop.application.waitForEvent('window');
    await page.getByRole('button', { name: /Quick capture/i }).click();
    const captureWin = await capturePromise;
    await expect(captureWin.getByRole('button', { name: 'Task', exact: true })).toBeVisible();
    await captureWin.getByRole('button', { name: 'Task', exact: true }).click();
    await captureWin.getByLabel('Task title').fill(capturedTaskTitle);
    const closed = captureWin.waitForEvent('close');
    await captureWin.getByRole('button', { name: 'Create task' }).click();
    await closed;

    await page.reload();
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await expect(page.getByText(capturedTaskTitle)).toBeVisible();
});

test('supports Bulk multi-select actions and Trash restore & permanent purge lifecycle', async ({
    desktop,
}) => {
    const page = desktop.page;
    const data = new TestDataFactory(desktop.profileDirectory);
    const projectName = data.project('Bulk Ops Project');
    const taskOne = data.task('Rotate staging token');
    const taskTwo = data.task('Verify WAL checkpoint');
    const trashNoteTitle = data.note('Recoverable Draft Spec');
    const purgeNoteTitle = data.note('Disposable Scratch Spec');

    await page.evaluate(
        async ({ pName, t1, t2, n1, n2 }) => {
            const api = (
                window as unknown as {
                    devLedger: {
                        projects: { create: (i: unknown) => Promise<{ id: string }> };
                        tasks: { create: (i: unknown) => Promise<{ id: string }> };
                        notes: { create: (i: unknown) => Promise<{ id: string }> };
                    };
                }
            ).devLedger;
            const proj = await api.projects.create({ name: pName, type: 'ongoing' });
            await api.tasks.create({ projectId: proj.id, title: t1, priority: 'medium' });
            await api.tasks.create({ projectId: proj.id, title: t2, priority: 'low' });
            await api.notes.create({ projectId: proj.id, title: n1, content: '<p>Keep me safe.</p>' });
            await api.notes.create({ projectId: proj.id, title: n2, content: '<p>Delete me forever.</p>' });
        },
        {
            pName: projectName,
            t1: taskOne,
            t2: taskTwo,
            n1: trashNoteTitle,
            n2: purgeNoteTitle,
        },
    );

    await page.reload();

    // 1. Multi-select tasks and bulk archive
    await page.getByRole('button', { name: 'Tasks', exact: true }).click();
    await page.getByRole('checkbox', { name: `Select task ${taskOne}` }).click();
    await page.getByRole('checkbox', { name: `Select task ${taskTwo}` }).click();
    const bulkBar = page.getByRole('region', { name: 'Bulk actions' });
    await expect(bulkBar).toBeVisible();
    await bulkBar.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(page.getByText(taskOne)).toHaveCount(0);
    await expect(page.getByText(taskTwo)).toHaveCount(0);

    // 2. Soft-delete two notes -> Restore first in Trash, permanently purge second
    await page.getByRole('button', { name: 'Notes', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(`^${trashNoteTitle}`) }).click();
    await page.getByRole('button', { name: 'Note actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete note', exact: true }).click();
    await page.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await expect(page.getByRole('button', { name: new RegExp(`^${trashNoteTitle}`) })).toHaveCount(0);

    await page.getByRole('button', { name: new RegExp(`^${purgeNoteTitle}`) }).click();
    await page.getByRole('button', { name: 'Note actions', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete note', exact: true }).click();
    await page.getByRole('button', { name: 'Move to trash', exact: true }).click();
    await expect(page.getByRole('button', { name: new RegExp(`^${purgeNoteTitle}`) })).toHaveCount(0);

    await page.getByRole('button', { name: 'Trash', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Trash', exact: true })).toBeVisible();

    const restoreRow = page.locator('.divide-y > div').filter({ hasText: trashNoteTitle });
    await expect(restoreRow).toBeVisible();
    await restoreRow.getByRole('button', { name: 'Restore' }).click();
    await expect(restoreRow).toHaveCount(0);

    const purgeRow = page.locator('.divide-y > div').filter({ hasText: purgeNoteTitle });
    await expect(purgeRow).toBeVisible();
    await purgeRow.getByRole('button', { name: 'Delete permanently' }).click();
    await page.getByRole('button', { name: 'Delete permanently' }).last().click();
    await expect(purgeRow).toHaveCount(0);

    // Restored note returns to Notes list; purged note stays gone
    await page.getByRole('complementary').getByRole('button', { name: 'Notes', exact: true }).click();
    await expect(page.getByRole('button', { name: new RegExp(`^${trashNoteTitle}`) })).toBeVisible();
    await expect(page.getByRole('button', { name: new RegExp(`^${purgeNoteTitle}`) })).toHaveCount(0);
});
