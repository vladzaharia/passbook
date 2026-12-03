import { expect, test } from '@playwright/test';
import { sandboxOrgId } from './helpers/sandbox.ts';
import { shots } from './helpers/shots.ts';
import { signInToWorkbench } from './helpers/workbench.ts';

/** The Design index on the Workbench token: the templates, Start from a blueprint, and the designer it opens. Needs `WALLET_E2E_PREVIEW=1`. */
test('Design index: start from a blueprint, then the list holds it', async ({ page }) => {
  test.setTimeout(300_000);
  await signInToWorkbench(page, { key: true });
  const org = await sandboxOrgId(page);
  await page.goto(`/workbench/o/${org}/design`);
  const start = page.getByRole('button', { name: 'Start from a blueprint' }).first();
  await expect(start).toBeVisible({ timeout: 20_000 });
  await shots(page, 'design-index-first');
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Choose a blueprint' });
  await expect(dialog.locator('ul button').first()).toBeVisible({ timeout: 20_000 });
  await shots(page, 'design-index-picker');
  await dialog.locator('ul button').first().click();
  await page.waitForURL(/\/workbench\/o\/[^/]+\/design\/[^/?#]+/, { timeout: 60_000 });
  await page.goto(`/workbench/o/${org}/design`);
  await expect(
    page.getByRole('list', { name: 'Templates' }).getByRole('link').first(),
  ).toBeVisible();
  await shots(page, 'design-index-list');
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(sideways).toBeLessThanOrEqual(0);
});
