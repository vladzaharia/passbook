import { expect, type Page, test } from '@playwright/test';
import { type Api, apiAs, recentAdminState, uid } from './helpers/api.ts';

// A failure trace would keep the create response, which holds a Test secret.
test.use({ trace: 'off' });
test.setTimeout(240_000);

const TEST = { 'x-passbook-mode': 'test' };
const NAME = 'Practice key';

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

async function freshOrg(page: Page): Promise<{ orgId: string; api: Api }> {
  await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid('rh12').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `RH12 ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, api };
}

const panel = (page: Page) => page.locator('[data-lesson-panel]');
const wizard = (page: Page) => page.getByRole('dialog', { name: 'New API key' });
const step = (page: Page, title: string) =>
  expect(panel(page).getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

async function makeTheKey(page: Page, orgId: string) {
  await page.goto(`/admin/o/${orgId}/api-keys`);
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
  await page
    .getByRole('button', { name: /^Create an API key/ })
    .first()
    .click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
  await step(page, 'New API key');
  await page.getByRole('button', { name: 'New API key' }).first().click();
  await step(page, 'Name it');
  await wizard(page).getByRole('textbox', { name: /^Name/ }).fill(NAME);
  await step(page, 'On to access');
  await wizard(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Pick access');
  await wizard(page)
    .getByRole('radio', { name: /^Read only/ })
    .click();
  await step(page, 'On to limits');
  await wizard(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Allowed IPs');
  await panel(page).getByRole('button', { name: 'Next' }).click();
  await step(page, 'Create it');
  await wizard(page)
    .getByRole('button', { name: /^(Next|Review)$/ })
    .click();
  await wizard(page).getByRole('button', { name: 'Create key' }).click();
  await step(page, 'Copy your key');
  await page.getByRole('button', { name: 'Copy API key' }).click();
  const done = page.getByRole('button', { name: 'Done' });
  if (await done.isVisible().catch(() => false)) await done.click();
  await step(page, 'Open actions');
  await page.getByRole('button', { name: `Actions for ${NAME}` }).click();
  await step(page, 'Revoke the key');
  await page.getByRole('menuitem', { name: 'Revoke' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click();
}

async function keys(api: Api, orgId: string, state: 'live' | 'revoked') {
  const res = await api.send(
    'GET',
    `/api/v1/api-keys?orgId=${orgId}&state=${state}&limit=50`,
    undefined,
    TEST,
  );
  return ((res.items ?? []) as { name: string; revokedAt: number | null }[]).filter(
    (k) => k.name === NAME,
  );
}

test('create-an-api-key: the lesson ends on a revoked Test key, and Discard keeps it revoked', async ({
  browser,
}) => {
  // Minting a key needs a sign-in under ten minutes old; the shared admin session is as old as the run.
  const context = await browser.newContext({ storageState: await recentAdminState() });
  const page = await context.newPage();
  const { orgId, api } = await freshOrg(page);
  try {
    await makeTheKey(page, orgId);
    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await keys(api, orgId, 'live')).length).toBe(0);
    const revoked = await keys(api, orgId, 'revoked');
    expect(revoked).toHaveLength(1);
    expect(revoked[0]?.revokedAt).not.toBeNull();
  } finally {
    // A failed run leaves its Test key and lesson row behind; discarding is a no-op after a pass.
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'create-an-api-key' },
      TEST,
    );
    await api.dispose();
    await context.close();
  }
});
