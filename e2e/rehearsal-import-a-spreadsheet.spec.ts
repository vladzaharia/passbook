import { expect, test } from '@playwright/test';
import { freshOrg, panel, startLesson, step, TEST } from './rehearsal/helpers.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.use({ trace: 'off' });
test.setTimeout(300_000);

const FILE = 'public/rehearsal/members.csv';

test('import-a-spreadsheet: the import is made, undone, and Discard leaves no practice pass', async ({
  page,
}) => {
  const { orgId, api } = await freshOrg(page, 'w2b');
  const passes = async () => {
    const res = await api.send('GET', `/api/v1/passes?orgId=${orgId}&limit=50`, undefined, TEST);
    return (res.items ?? []) as { id: string }[];
  };
  try {
    await startLesson(page, `/admin/o/${orgId}/passes`, /^Import a spreadsheet/);

    await step(page, 'Open Import');
    await page.getByRole('link', { name: 'Import', exact: true }).click();
    await step(page, 'Pick a template');
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, 'Get a file');
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, 'Add the file');
    await page.locator('input[type=file]').setInputFiles(FILE);
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await step(page, 'Match columns');
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, 'Check the rows');
    await page.getByRole('button', { name: /^Check/ }).click();
    await step(page, 'Read the result');
    await panel(page).getByRole('button', { name: 'Next' }).click();

    await step(page, 'Issue them');
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: 'Issue 3 passes', exact: true }).click();
    await expect(page.getByText('3 passes issued')).toBeVisible({ timeout: 60_000 });

    await step(page, 'Read the tally');
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, 'Undo the import');
    await page.getByRole('button', { name: 'Undo import' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Undo import' }).click();

    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 60_000 });
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await passes()).length, { timeout: 30_000 }).toBe(0);
  } finally {
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'import-a-spreadsheet' },
      TEST,
    );
    await api.dispose();
  }
});
