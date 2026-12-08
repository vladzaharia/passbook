import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { type Api, apiAs, uid } from '../helpers/api.ts';

export const TEST = { 'x-passbook-mode': 'test' };

/**
 * Tour rows are per person and shared by every spec, so each test reads its own in-memory copy.
 * Writes also reach the server: it stamps the lesson's start, which marking a made item needs.
 */
async function ownTours(page: Page) {
  const rows = new Map<string, unknown>();
  await page.route('**/api/v1/me/tours**', async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const res = await route.fetch();
      if (res.ok()) {
        const row = (await res.json()) as { tourId: string };
        rows.set(row.tourId, row);
      }
      return route.fulfill({ response: res });
    }
    return route.fulfill({ json: { items: [...rows.values()] } });
  });
}

export async function freshOrg(page: Page, tag: string): Promise<{ orgId: string; api: Api }> {
  await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid(tag).toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `${tag} ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, api };
}

export const panel = (page: Page) => page.locator('[data-lesson-panel]');

export const step = (page: Page, title: string) =>
  expect(panel(page).getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

/** Switch the Console to Test, dismiss the welcome, open Rehearsal and start the lesson. */
export async function startLesson(page: Page, path: string, lesson: RegExp) {
  await page.goto(path);
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
  await page.getByRole('button', { name: lesson }).first().click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
}
