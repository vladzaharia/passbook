import { expect, type Page, test } from '@playwright/test';
import { type Api, apiAs, uid } from '../helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.setTimeout(240_000);

const TEST = { 'x-passbook-mode': 'test' };
const NAME = 'Corner Coffee card';
const EMAIL = 'alex@example.com';

/** Tour rows are per person and shared by every spec, so each test reads its own copy; writes still reach the server. */
async function ownTours(page: Page) {
  const rows = new Map<string, unknown>();
  await page.route('**/api/v1/me/tours**', async (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      const tourId = decodeURIComponent(new URL(req.url()).pathname.split('/').pop() ?? '');
      const row = { tourId, ...req.postDataJSON(), updatedAt: Date.now() };
      rows.set(tourId, row);
      // The server keeps its own row too: marking practice reads when the lesson started.
      return route.continue();
    }
    return route.fulfill({ json: { items: [...rows.values()] } });
  });
}

async function freshOrg(page: Page): Promise<{ orgId: string; api: Api }> {
  await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid('rh9').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `RH9 ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, api };
}

async function testMode(page: Page) {
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
}

const panel = (page: Page) => page.locator('[data-lesson-panel]');

async function start(page: Page, title: string) {
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal' }).click();
  await page
    .getByRole('button', { name: new RegExp(`^${title}`) })
    .first()
    .click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
}

/** The panel is in the top layer and nothing covers it. */
async function onTop(page: Page) {
  const ok = await panel(page).evaluate((el) => {
    if (!el.matches(':popover-open')) return false;
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit !== null && el.contains(hit);
  });
  expect(ok).toBe(true);
}

async function step(page: Page, title: string) {
  try {
    await expect(panel(page).getByText(title, { exact: true }).first()).toBeVisible({
      timeout: 20_000,
    });
  } catch (error) {
    const shown = await panel(page)
      .textContent()
      .catch(() => '(no panel)');
    throw new Error(`Step "${title}" not shown at ${page.url()}; panel reads: ${shown}`, {
      cause: error,
    });
  }
}

async function startFromBlueprint(page: Page, orgId: string) {
  await page.goto(`/admin/o/${orgId}/blueprints`);
  await testMode(page);
  await start(page, 'Start from a blueprint');
  await step(page, 'Blueprints');
  await panel(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Find the stamp card');
  await page.getByPlaceholder('Search blueprints').fill('stamp');
  await step(page, 'Use it');
  await page.getByRole('button', { name: 'Use Stamp card' }).click();
  await step(page, 'Name it');
  await page.getByRole('textbox', { name: /^Name/ }).fill(NAME);
  await step(page, 'Next step');
  await page.getByRole('button', { name: 'Next' }).last().click();
  await step(page, 'Add a logo');
  await page
    .locator('[data-tour="bp-logo"] input[type="file"]')
    .setInputFiles('public/rehearsal/corner-coffee-logo.png');
  await step(page, 'Pick a colour');
  await page
    .getByRole('radio', { name: /^Card colour|^(?!Blueprint)/ })
    .nth(1)
    .click();
  await step(page, 'Set the reward');
  await page.getByRole('combobox', { name: 'Stamps for a reward' }).click();
  await page.getByRole('option', { name: '8', exact: true }).click();
  await step(page, 'Create it');
  await page.getByRole('button', { name: /^(Next|Review)$/ }).click();
  await page.getByRole('button', { name: 'Create template' }).click();
}

async function issueAPass(page: Page, orgId: string, api: Api) {
  await page.goto(`/admin/o/${orgId}/passes`);
  await testMode(page);
  await start(page, 'Issue a pass');
  await step(page, 'New pass');
  await page.getByRole('link', { name: 'New pass' }).first().click();
  await step(page, 'Pick the template');
  await onTop(page);
  await page.getByRole('radio', { name: new RegExp(NAME) }).click({ force: true });
  await step(page, 'Holder name');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Alex Morgan');
  await step(page, 'Card number');
  await page.getByRole('textbox', { name: 'Card number' }).fill('CARD-0001');
  await step(page, 'Stamps');
  await page.getByRole('spinbutton', { name: 'Stamps' }).fill('3');
  await step(page, 'Holder email');
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('textbox', { name: /^Holder email/ }).fill(EMAIL);
  await step(page, 'Test mode');
  await page
    .getByRole('main')
    .getByRole('button', { name: /^(Next|Review)$/ })
    .click();
  await onTop(page);
  await panel(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Create it');
  await page.getByRole('button', { name: 'Create and send' }).click();
  await step(page, 'Open the inbox');
  // The email is sent by a queue job; the inbox page reads once on arrival.
  await expect
    .poll(async () => (await rows(api, `/api/v1/test-inbox?orgId=${orgId}&limit=5`)).length, {
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  await page.getByRole('link', { name: 'Test inbox' }).first().click();
  await step(page, 'Read it');
  await page.locator('[data-tour="ti-row"]').first().click();
}

async function rows(api: Api, path: string) {
  const res = await api.send('GET', path, undefined, TEST);
  return (res.items ?? []) as { id: string; name?: string; holderEmail?: string }[];
}

test('start-from-blueprint ends on the template page; Keep keeps it', async ({ page }) => {
  const { orgId, api } = await freshOrg(page);
  await startFromBlueprint(page, orgId);
  await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
  await panel(page).getByRole('button', { name: 'Keep' }).click();
  const made = (await rows(api, `/api/v1/templates?orgId=${orgId}&limit=200`)).filter(
    (t) => t.name === NAME,
  );
  expect(made.length).toBeGreaterThan(0);
  await api.dispose();
});

test('start-from-blueprint: Discard leaves no template', async ({ page }) => {
  const { orgId, api } = await freshOrg(page);
  await startFromBlueprint(page, orgId);
  await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
  await panel(page).getByRole('button', { name: 'Discard' }).click();
  await expect
    .poll(
      async () =>
        (await rows(api, `/api/v1/templates?orgId=${orgId}&limit=200`)).filter(
          (t) => t.name === NAME,
        ).length,
    )
    .toBe(0);
  await api.dispose();
});

test('issue-a-pass: panel over the wizard, then Keep keeps the pass', async ({ page }) => {
  const { orgId, api } = await freshOrg(page);
  await issueAPass(page, orgId, api);
  await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
  await panel(page).getByRole('button', { name: 'Keep' }).click();
  const passes = (await rows(api, `/api/v1/passes?orgId=${orgId}&limit=50`)).filter(
    (p) => p.holderEmail === EMAIL,
  );
  expect(passes).toHaveLength(1);
  await api.dispose();
});

test('issue-a-pass: Discard leaves no rows', async ({ page }) => {
  const { orgId, api } = await freshOrg(page);
  await issueAPass(page, orgId, api);
  await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
  await panel(page).getByRole('button', { name: 'Discard' }).click();
  await expect
    .poll(
      async () =>
        (await rows(api, `/api/v1/passes?orgId=${orgId}&limit=50`)).filter(
          (p) => p.holderEmail === EMAIL,
        ).length,
    )
    .toBe(0);
  expect(await rows(api, `/api/v1/practice?orgId=${orgId}&lessonId=issue-a-pass`)).toHaveLength(0);
  await api.dispose();
});
