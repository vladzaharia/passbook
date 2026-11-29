import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, uid } from './helpers/api.ts';

const DIR = process.env.SHOTS_DIR;
const WIDTHS = [
  [1440, 900],
  [1024, 768],
  [820, 1180],
  [390, 844],
] as const;

/** The state at 1440, 1024, 820 and 390, light and dark. No-op unless SHOTS_DIR is set. */
async function shoot(
  page: Page,
  name: string,
  widths: readonly (typeof WIDTHS)[number][] = WIDTHS,
) {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  const before = page.viewportSize();
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const [width, height] of widths) {
      await page.setViewportSize({ width, height });
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      await page.screenshot({ path: `${DIR}/${name}-${width}-${scheme}.png`, fullPage: true });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  if (before) await page.setViewportSize(before);
}

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(120_000);

async function newOrg(preset: string, overrides: Record<string, { value: number }> = {}) {
  const api = await apiAs('admin');
  const slug = uid('plan67').toLowerCase();
  const org = await api.send<{ id: string }>('POST', '/api/v1/orgs', {
    slug,
    name: `Plan ${slug}`,
    addMe: true,
    preset,
  });
  if (Object.keys(overrides).length > 0) {
    const url = `/api/v1/platform/orgs/${org.id}/entitlements`;
    const state = await api.get<{ revision: number }>(url);
    await api.send('PUT', url, { expectedRevision: state.revision, preset, overrides });
  }
  await api.dispose();
  return org.id;
}

const contrast = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
};

test('Overview carries no plan card, and Plan lists limits, features and the footer', async ({
  page,
}) => {
  const id = await newOrg('standard');
  await page.goto(`/admin/o/${id}`);
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  await expect(page.getByRole('region', { name: 'First pass' })).toBeVisible();
  await expect(page.getByText('Powered by PassBook')).toHaveCount(0);
  await shoot(page, 'overview-normal');

  await page.getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/o/${id}/plan$`));
  await expect(page.getByRole('heading', { name: 'Season Pass' })).toBeVisible();
  const limits = page.getByRole('region', { name: 'Limits' });
  await expect(limits.getByText('0 of 250')).toBeVisible();
  const features = page.getByRole('region', { name: 'Features' });
  await expect(features.getByText('Apple', { exact: true })).toBeVisible();
  await shoot(page, 'plan-standard');
  expect(await contrast(page)).toEqual([]);
});

test('Overview names a limit at 80% or more and links to Plan', async ({ page }) => {
  const id = await newOrg('trial', { members: { value: 1 } });
  await page.goto(`/admin/o/${id}`);
  const notice = page.getByText('Members: 1 of 1');
  await expect(notice).toBeVisible();
  await shoot(page, 'overview-at-limit');
  await page.getByRole('main').getByRole('link', { name: 'Plan', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/o/${id}/plan$`));
  await expect(page.getByRole('region', { name: 'Limits' }).getByText('1 of 1')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Features' }).getByText('Samsung', { exact: true }),
  ).toHaveCount(0);
  await shoot(page, 'plan-trial-at-limit');
});

test('the plan picker shows seven equal tiles, compares and confirms', async ({ page }) => {
  const id = await newOrg('standard');
  await page.goto(`/admin/platform/orgs/${id}?tab=features`);
  const group = page.getByRole('radiogroup', { name: 'Plan' });
  await expect(group).toBeVisible();
  await expect(group.getByRole('radio')).toHaveCount(7);
  await expect(page.getByText('Current')).toHaveCount(1);
  await page.waitForTimeout(800);
  await shoot(page, 'picker');

  await page.getByRole('radio', { name: 'All Access' }).check({ force: true });
  await expect(page.getByText('All Access instead of Season Pass').first()).toBeVisible();
  await shoot(page, 'picker-picked');

  await page.getByRole('button', { name: 'Compare' }).click();
  const sheet = page.getByRole('dialog', { name: 'Compare plans' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText(/^Updated /)).toBeVisible();
  await page.waitForTimeout(500);
  await shoot(page, 'picker-compare', [WIDTHS[0], WIDTHS[3]]);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Apply All Access' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible();
  await page.waitForTimeout(400);
  await shoot(page, 'picker-confirm', [WIDTHS[0], WIDTHS[3]]);
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toBeHidden();
  expect(await contrast(page)).toEqual([]);
});
