import { expect, type Page, test } from '@playwright/test';
import { COPY } from '../../src/shared/tours/lessons/staff-and-pins/copy.ts';
import { type Api, apiAs, uid } from '../helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
// A failure trace would keep the PIN the server returns.
test.use({ trace: 'off' });
test.setTimeout(240_000);

const TEST = { 'x-passbook-mode': 'test' };
const { add, reset, person } = COPY;

/** Tour rows are per person and shared by every spec, so each test reads its own in-memory copy. */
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
  const slug = uid('w2a').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `W2a ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, api };
}

const panel = (page: Page) => page.locator('[data-lesson-panel]');
const step = (page: Page, title: string) =>
  expect(panel(page).getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
const dialog = (page: Page) => page.getByRole('dialog');

async function savePin(page: Page) {
  await dialog(page).getByRole('checkbox', { name: 'I saved the PIN' }).check();
  await dialog(page).getByRole('button', { name: 'Done' }).click();
}

async function drive(page: Page, orgId: string) {
  await page.goto(`/admin/o/${orgId}/scanning`);
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal' }).click();
  await page
    .getByRole('button', { name: /^Staff and PINs/ })
    .first()
    .click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });

  await step(page, add.tabTitle);
  await page.getByRole('tab', { name: 'Staff' }).click();
  await step(page, add.bannerTitle);
  await panel(page).getByRole('button', { name: 'Next' }).click();
  await step(page, add.addTitle);
  await page.getByRole('button', { name: 'Add staff' }).first().click();
  await step(page, add.nameTitle);
  await dialog(page).getByRole('textbox', { name: /^Name/ }).fill(person);
  await step(page, add.roleTitle);
  await dialog(page).getByRole('radio', { name: /^Desk/ }).click();
  await step(page, add.saveTitle);
  await dialog(page).getByRole('button', { name: 'Add staff' }).click();
  await step(page, add.savedTitle);
  await savePin(page);

  await step(page, reset.menuTitle);
  await page.getByRole('button', { name: `Actions for ${person}` }).click();
  await step(page, reset.editTitle);
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  await step(page, reset.managerTitle);
  await dialog(page)
    .getByRole('radio', { name: /^Manager/ })
    .click();
  await step(page, reset.confirmTitle);
  await dialog(page).getByRole('button', { name: 'Save' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Change role' }).click();
  await step(page, reset.menuAgainTitle);
  await page.getByRole('button', { name: `Actions for ${person}` }).click();
  await step(page, reset.resetTitle);
  await page.getByRole('menuitem', { name: 'Reset PIN' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reset PIN' }).click();
  await step(page, reset.newPinTitle);
  await savePin(page);
}

/** The learner's own rows by the person's name, practice or not; Discard hard-deletes, so none stay. */
async function rows(api: Api, orgId: string) {
  const res = await api.send(
    'GET',
    `/api/v1/scan-staff?orgId=${orgId}&q=${encodeURIComponent(person)}&limit=50`,
    undefined,
    TEST,
  );
  return ((res.items ?? []) as { name: string; practice?: boolean }[]).filter(
    (s) => s.name === person,
  );
}

test('staff-and-pins: add a practice person, change role and reset, and Discard deletes them', async ({
  page,
}) => {
  const { orgId, api } = await freshOrg(page);
  try {
    await drive(page, orgId);
    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
    const made = await rows(api, orgId);
    expect(made).toHaveLength(1);
    expect(made[0]?.practice).toBe(true);
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await rows(api, orgId)).length).toBe(0);
  } finally {
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'staff-and-pins' },
      TEST,
    );
    await api.dispose();
  }
});

test('staff-and-pins: a replay with the own practice row still there adds it as new', async ({
  page,
}) => {
  const { orgId, api } = await freshOrg(page);
  try {
    const old = await api.send(
      'POST',
      '/api/v1/scan-staff',
      { orgId, name: 'Earlier Practice', role: 'door', practice: true },
      TEST,
    );
    expect(old.staff?.practice).toBe(true);
    await drive(page, orgId);
    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
    const all = await api.send(
      'GET',
      `/api/v1/scan-staff?orgId=${orgId}&limit=50`,
      undefined,
      TEST,
    );
    const own = ((all.items ?? []) as { name: string; practice?: boolean }[]).filter(
      (s) => s.practice === true,
    );
    expect(own.map((s) => s.name)).toEqual([person]);
  } finally {
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'staff-and-pins' },
      TEST,
    );
    await api.dispose();
  }
});
