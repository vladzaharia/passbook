import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, uid } from './helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(120_000);

/** signInAs leaves the console tour dismissed; these specs opt back in by clearing the browser's copy once. */
async function optIn(page: Page) {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('tour-opt-in')) return;
    sessionStorage.setItem('tour-opt-in', '1');
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
}

async function freshOrg(page: Page) {
  const api = await apiAs('admin');
  const slug = uid('tour').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `Tour ${slug}`, addMe: true });
  await api.dispose();
  await optIn(page);
  await page.goto(`/admin/o/${org.id}`);
  return org.id as string;
}

const card = (page: Page) => page.locator('[data-tour-own]');
const welcome = (page: Page) => page.getByRole('dialog');

test('welcome, Start tour, five stops, then a blueprint tile', async ({ page }) => {
  await freshOrg(page);
  await expect(welcome(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Start tour' }).click();
  for (let i = 1; i <= 4; i++) {
    await expect(card(page).getByText(`${i} of 5`)).toBeVisible();
    await expect(card(page).getByRole('heading')).toBeFocused();
    await card(page).getByRole('button', { name: 'Next' }).click();
  }
  await expect(card(page).getByText('5 of 5')).toBeVisible();
  await page
    .locator('[data-tour="first-pass-tiles"] a, [data-tour="first-pass-tiles"] button')
    .first()
    .click();
  await expect(card(page)).toHaveCount(0);
});

test('Not now leaves the pointer at the Tours button', async ({ page }) => {
  await freshOrg(page);
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(welcome(page)).toHaveCount(0);
  await expect(page.getByText('Tours are here').locator('visible=true')).toBeVisible();
});

test('Esc ends the tour; the Tours menu continues it', async ({ page }) => {
  await freshOrg(page);
  await page.getByRole('button', { name: 'Start tour' }).click();
  await card(page).getByRole('button', { name: 'Next' }).click();
  await expect(card(page).getByText('2 of 5')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tours' })).toBeFocused();
  await page.getByRole('button', { name: 'Tours' }).click();
  await page.getByRole('button', { name: /Continue/ }).click();
  await expect(card(page).getByText('2 of 5')).toBeVisible();
  // Axe on a step.
  const results = await new AxeBuilder({ page }).include('[data-tour-own]').analyze();
  expect(results.violations).toEqual([]);
});
