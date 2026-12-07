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

type Row = { tourId: string; status: string; step: number; version: number; updatedAt: number };

/**
 * The tour rows are per person and every spec shares the admin sign-in, so each test gets its own
 * in-memory copy of the endpoint: it starts with no rows and records what the page writes.
 */
async function ownTours(page: Page) {
  const rows = new Map<string, Row>();
  const puts: Row[] = [];
  await page.route('**/api/v1/me/tours**', async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const tourId = decodeURIComponent(new URL(req.url()).pathname.split('/').pop() ?? '');
      const row = { tourId, ...req.postDataJSON(), updatedAt: Date.now() } as Row;
      rows.set(tourId, row);
      puts.push(row);
      return route.fulfill({ json: row });
    }
    return route.fulfill({ json: { items: [...rows.values()] } });
  });
  return puts;
}

async function freshOrg(page: Page) {
  const puts = await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid('tour').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `Tour ${slug}`, addMe: true });
  await api.dispose();
  await optIn(page);
  await page.goto(`/admin/o/${org.id}`);
  return puts;
}

const card = (page: Page) => page.locator('[data-tour-own]');
const welcome = (page: Page) => page.getByRole('dialog');

test('welcome, Start tour, five stops, then a blueprint tile', async ({ page }) => {
  const puts = await freshOrg(page);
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
  await expect.poll(() => puts.at(-1)?.status).toBe('done');
  await expect(page.getByText('Tour finished')).toBeVisible();
  await expect(page.locator('main[inert], #root[inert], body > [inert]')).toHaveCount(0);
});

test('Not now leaves the pointer at the Rehearsal button', async ({ page }) => {
  await freshOrg(page);
  await expect(welcome(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Not now' }).click();
  await expect(welcome(page)).toHaveCount(0);
  const pointer = page.getByText('Rehearsal is here').locator('visible=true');
  await expect(pointer).toBeVisible();
  await expect(pointer).toHaveCount(0, { timeout: 12_000 });
});

test('Esc ends the tour; the Rehearsal menu continues it', async ({ page }) => {
  await freshOrg(page);
  await expect(welcome(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal' }).click();
  await page.getByRole('button', { name: /\d+ steps/ }).click();
  await card(page).getByRole('button', { name: 'Next' }).click();
  await expect(card(page).getByText('2 of 5')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rehearsal' })).toBeFocused();
  await page.getByRole('button', { name: 'Rehearsal' }).click();
  await page.getByRole('button', { name: /Continue/ }).click();
  await expect(card(page).getByText('2 of 5')).toBeVisible();
  // Axe on a step.
  const results = await new AxeBuilder({ page }).include('[data-tour-own]').analyze();
  expect(results.violations).toEqual([]);
});

test('on a phone the Rehearsal row opens the menu and it stays open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await freshOrg(page);
  await expect(welcome(page)).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: /^Rehearsal/ }).click();
  const start = page.getByRole('button', { name: /\d+ steps/ });
  await expect(start).toBeVisible();
  // Past the account menu's exit animation, which used to hand focus back and dismiss the popover.
  await page.waitForTimeout(600);
  await expect(start).toBeVisible();
  await start.click();
  await expect(card(page)).toBeVisible();
});
