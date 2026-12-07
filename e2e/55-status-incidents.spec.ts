import { expect, type Page, test } from '@playwright/test';
import { INCIDENT_PRESETS } from '../src/shared/copy/incident-presets.ts';
import {
  INCIDENT_DETAIL,
  INCIDENT_PAGE,
  INCIDENT_STATE,
  INCIDENT_WIZARD,
} from '../src/shared/copy/incidents.ts';
import { uid } from './helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });

/** The public note row for one title on /developers/status. */
const publicNote = (page: Page, title: string) => page.locator('li.incident', { hasText: title });

test('an incident opens from a preset, shows publicly, resolves into History, and is withdrawn', async ({
  page,
  browser,
}) => {
  // The public page is cached for 30 s, so each public check may wait out one window.
  test.setTimeout(240_000);
  const title = uid('Delayed pushes');
  const note = 'Apple push is slow. Passes still update.';
  const [preset] = INCIDENT_PRESETS;
  if (!preset) throw new Error('no incident presets');
  const update = 'Queue is draining.';

  await page.goto('/admin/platform/status');
  await page
    .getByRole('navigation')
    .getByRole('link', { name: INCIDENT_PAGE.title, exact: true })
    .click();
  await expect(page.getByRole('heading', { name: INCIDENT_PAGE.title, level: 1 })).toBeVisible();
  await page.getByRole('link', { name: INCIDENT_PAGE.newIncident }).first().click();

  // Start from a preset, name it, keep the audience at Everyone.
  await page
    .getByRole('group', { name: INCIDENT_WIZARD.steps.start.title })
    .getByText(preset.label, { exact: true })
    .click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByLabel(INCIDENT_WIZARD.field.title).fill(title);
  await page.getByLabel(INCIDENT_WIZARD.field.note).fill(note);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: INCIDENT_WIZARD.open }).click();

  // The detail page: post an update.
  await expect(page).toHaveURL(/\/admin\/platform\/incidents\/[^/]+$/);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  const composer = page.getByRole('heading', { name: INCIDENT_DETAIL.post.title });
  await expect(composer).toBeVisible();
  await page.getByLabel(INCIDENT_DETAIL.post.text, { exact: false }).fill(update);
  await page.getByRole('button', { name: INCIDENT_DETAIL.post.title }).click();
  await expect(page.getByText(INCIDENT_DETAIL.post.posted)).toBeVisible();
  // The previews repeat the text, so the first match is enough.
  await expect(page.getByText(update).first()).toBeVisible();
  const detailUrl = page.url();

  // A signed-out visitor sees it on the public page.
  const visitor = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const pub = await visitor.newPage();
  await expect(async () => {
    await pub.goto('/developers/status');
    await expect(publicNote(pub, title)).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 70_000 });
  await expect(publicNote(pub, title)).toContainText(update);

  // The Status page points at the open incident.
  await page.goto('/admin/platform/status');
  await expect(page.getByRole('link', { name: INCIDENT_PAGE.view })).toBeVisible();

  // Resolve: it moves from Open to History.
  await page.goto(detailUrl);
  await page.getByRole('button', { name: INCIDENT_DETAIL.resolve, exact: true }).click();
  await page
    .getByRole('dialog', { name: INCIDENT_DETAIL.resolveDialog.title })
    .getByRole('button', { name: INCIDENT_DETAIL.resolveDialog.submit })
    .click();
  await expect(page.getByText(INCIDENT_DETAIL.resolveDialog.done)).toBeVisible();
  await page.goto('/admin/platform/incidents');
  const history = page.getByRole('region', { name: INCIDENT_PAGE.history });
  const row = history.getByRole('row', { name: new RegExp(title) });
  await expect(row).toContainText(INCIDENT_STATE.resolved);

  // Withdraw: it is gone from the public page, and History keeps it.
  await row.getByRole('link', { name: title }).click();
  await page.getByRole('button', { name: INCIDENT_DETAIL.withdraw.button }).click();
  await page
    .getByRole('alertdialog', { name: INCIDENT_DETAIL.withdraw.confirmTitle })
    .getByRole('button', { name: INCIDENT_DETAIL.withdraw.confirm })
    .click();
  await expect(page.getByText(INCIDENT_DETAIL.withdraw.done)).toBeVisible();
  await expect(async () => {
    await pub.goto('/developers/status');
    await expect(publicNote(pub, title)).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: 70_000 });
  await visitor.close();
});
