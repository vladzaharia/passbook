import { expect, type Page, test } from '@playwright/test';
import { type Api, apiAs, uid } from './helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.use({ trace: 'off' });
// The issues list and the save bar float over the short default page and cover the lower controls.
test.use({ viewport: { width: 1440, height: 1100 } });
test.setTimeout(300_000);

const TEST = { 'x-passbook-mode': 'test' };
const KIT = /^Corner Coffee kit /;
const LOGO = 'public/rehearsal/corner-coffee-logo.png';

/** Tour rows are per person and shared by every spec, so each test reads its own in-memory copy. */
async function ownTours(page: Page) {
  // The welcome is already answered: offered mid-lesson (after the redirect into the template) it
  // opens a modal over the designer, and the lesson is resumed only when the welcome loses the race.
  const rows = new Map<string, unknown>([
    [
      'console',
      {
        tourId: 'console',
        kind: 'tour',
        status: 'done',
        step: 0,
        chapter: 0,
        context: null,
        version: 1,
        updatedAt: Date.now(),
      },
    ],
  ]);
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

async function freshOrg(page: Page): Promise<{ orgId: string; api: Api }> {
  await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid('w2c').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `W2c ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, api };
}

const panel = (page: Page) => page.locator('[data-lesson-panel]');
const tour = (page: Page, id: string) => page.locator(`[data-tour="${id}"]`).first();
// The step's own heading: a chapter name in the panel's list would match the title a step early.
const step = (page: Page, title: string) =>
  expect(panel(page).getByRole('heading', { name: title, exact: true })).toBeVisible({
    timeout: 20_000,
  });

async function design(page: Page, orgId: string) {
  await page.goto(`/admin/o/${orgId}/templates`);
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
  await page
    .getByRole('button', { name: /^Design a pass/ })
    .first()
    .click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
  await step(page, 'Open the designer');
  await page.getByRole('link', { name: KIT }).first().click();
  await tour(page, 'dz-design').click();

  await step(page, 'Colors');
  await tour(page, 'dz-section-colors').click();
  await step(page, 'Background');
  await tour(page, 'dz-color-background').fill('#fff4e0');
  await step(page, 'Low contrast');
  await tour(page, 'dz-color-text').fill('#fff0d0');
  await step(page, 'Fix it');
  await tour(page, 'dz-color-text').fill('#2b1d0e');

  await step(page, 'Images');
  await tour(page, 'dz-section-images').click();
  await step(page, 'Logo');
  await page.locator('[data-target="images:logo"] input[type="file"]').setInputFiles(LOGO);
  await step(page, 'Undo');
  await tour(page, 'dz-undo').click();
  await step(page, 'Redo');
  await tour(page, 'dz-redo').click();

  await step(page, 'Inputs');
  await tour(page, 'dz-section-inputs').click();
  await step(page, 'Add input');
  await tour(page, 'dz-input-add').click();
  await step(page, 'Label');
  await tour(page, 'dz-input-label').fill('Member tier');
  await step(page, 'Required');
  await tour(page, 'dz-input-required').click();
  await step(page, 'Sample');
  await tour(page, 'dz-input-sample').fill('Gold');

  await step(page, 'Secondary fields');
  await tour(page, 'dz-section-secondary').click();
  await step(page, 'Add field');
  await tour(page, 'dz-field-add').click();
  await step(page, 'Label');
  await tour(page, 'dz-field-label').fill('Tier');
  await step(page, 'Bind it');
  await tour(page, 'dz-field-source').click();
  await page.getByRole('option', { name: 'Input: Member tier' }).click();

  await step(page, 'Stamps');
  await tour(page, 'dz-section-stamps').click();
  await step(page, 'Fewer stamps');
  await tour(page, 'dz-stamps-fewer').click();
  await step(page, 'More stamps');
  await tour(page, 'dz-stamps-more').click();
  await step(page, 'Stamp art');
  await page
    .locator('[data-target="stamps:filled"] input[type="file"]')
    .setInputFiles('public/rehearsal/corner-coffee-stamp.png');
  await step(page, 'Barcode');
  await tour(page, 'dz-section-barcode').click();
  await step(page, 'Alt text');
  await tour(page, 'dz-barcode-alt').click();
  await page.keyboard.press('Escape');
  await step(page, 'Relevance');
  await tour(page, 'dz-section-relevance').click();
  await step(page, 'Expiry');
  await page.getByRole('checkbox', { name: 'Never expires' }).uncheck();
  await tour(page, 'dz-expiry').locator('input[type="datetime-local"]').fill('2027-12-31T09:00');

  await step(page, 'Issues');
  await panel(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Save');
  await tour(page, 'dz-save').click();
}

test('design-a-pass: the lesson ends on a saved version, and Discard leaves no practice rows', async ({
  page,
}) => {
  const { orgId, api } = await freshOrg(page);
  try {
    await design(page, orgId);
    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    await expect
      .poll(async () => {
        const res = await api.send(
          'GET',
          `/api/v1/practice?orgId=${orgId}&lessonId=design-a-pass`,
          undefined,
          TEST,
        );
        return (res.items as unknown[]).length;
      })
      .toBe(0);
  } finally {
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'design-a-pass' },
      TEST,
    );
    await api.dispose();
  }
});
