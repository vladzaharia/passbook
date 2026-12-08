import { expect, type Page, test } from '@playwright/test';
import { COPY } from '../src/shared/tours/lessons/run-the-session/copy.ts';
import { type Api, apiAs, uid } from './helpers/api.ts';

test.use({ storageState: 'e2e/.auth/admin.json', reducedMotion: 'reduce' });
test.use({ trace: 'off' });
test.setTimeout(300_000);

const TEST = { 'x-passbook-mode': 'test' };
const { read, hold, scan } = COPY;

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

async function freshOrg(page: Page): Promise<{ orgId: string; orgName: string; api: Api }> {
  await ownTours(page);
  const api = await apiAs('admin');
  const slug = uid('w2a').toLowerCase();
  const org = await api.send('POST', '/api/v1/orgs', { slug, name: `W2a ${slug}`, addMe: true });
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('wl-tours')) localStorage.removeItem(key);
  });
  return { orgId: org.id as string, orgName: org.name as string, api };
}

const panel = (page: Page) => page.locator('[data-lesson-panel]');
const step = (page: Page, title: string) =>
  expect(panel(page).getByText(title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });

async function start(page: Page, orgId: string) {
  await page.goto(`/admin/o/${orgId}/scanning`);
  const toggle = page.getByRole('radio', { name: 'Test' });
  await toggle.click();
  await expect(toggle).toBeChecked();
  const welcome = page.getByRole('dialog');
  if (await welcome.isVisible().catch(() => false))
    await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
  await page
    .getByRole('button', { name: /^Run the session/ })
    .first()
    .click();
  await expect(panel(page)).toBeVisible({ timeout: 30_000 });
}

async function checkIns(api: Api, orgId: string) {
  const res = await api.send('GET', `/api/v1/scans?orgId=${orgId}&limit=100`, undefined, TEST);
  return ((res.items ?? []) as { kind: string; outcome: string }[]).filter(
    (r) => r.kind === 'add' && r.outcome === 'ok',
  );
}

test('run-the-session: read the page, pause and resume, then a typed check-in as Scan as Admin', async ({
  page,
}) => {
  const { orgId, orgName, api } = await freshOrg(page);
  try {
    await start(page, orgId);

    await step(page, read.openTitle);
    // The kit's session must be listed before the click: leaving while the first step still seeks its list drops the chapter.
    await expect(page.locator('[data-tour="ss-list"]')).toBeVisible();
    await page
      .getByRole('link', { name: /Front desk/ })
      .first()
      .click();
    await step(page, read.setupTitle);
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, read.devicesTitle);
    await page.locator('[data-tour="ss-devices"]').click();
    await step(page, read.activityTitle);
    await page.locator('[data-tour="ss-activity"]').click();
    await step(page, read.tonightTitle);
    await page.locator('[data-tour="ss-tonight"]').click();

    await step(page, hold.menuTitle);
    await page.locator('[data-tour="ss-more"]').click();
    await step(page, hold.pauseTitle);
    await page.getByRole('menuitem', { name: 'Pause' }).click();
    await step(page, hold.resumeTitle);
    await page.locator('[data-tour="ss-resume"]').click();

    await step(page, scan.openTitle);
    const href = await page.locator('[data-tour="ss-scan-admin"]').getAttribute('href');
    expect(href).toContain('/scan?admin=1');
    await page.goto(`${href}&mode=test`);
    // Scan as Admin never picks the organization for you: choose the lesson's, then join.
    await page.getByRole('combobox', { name: 'Organization' }).click();
    await page.getByRole('option', { name: orgName, exact: true }).click();
    await page.getByRole('button', { name: 'Join session', exact: true }).click();
    await page.getByTestId('scan-start').click();
    await page.getByRole('button', { name: 'Search or type a code', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name, email or code' }).fill('alex@example.com');
    await page.locator('[data-lookup-result]', { hasText: 'Alex Morgan' }).click();
    await page.getByRole('button', { name: 'Add stamp', exact: true }).click();
    await expect(page.getByTestId('scan-result')).toBeVisible();
    expect(await checkIns(api, orgId)).toHaveLength(1);

    // Back in the Console the lesson reads the new check-in and finishes.
    await page.goto(`/admin/o/${orgId}/scanning`);
    await page.getByRole('button', { name: 'Rehearsal', exact: true }).click();
    await page
      .getByRole('button', { name: /^Continue/ })
      .first()
      .click();
    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 40_000 });
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    const left = await api.send(
      'GET',
      `/api/v1/scanning-sessions?orgId=${orgId}&limit=50`,
      undefined,
      TEST,
    );
    expect((left.items as { status: string }[]).filter((s) => s.status === 'active')).toHaveLength(
      0,
    );
  } finally {
    await api.send(
      'POST',
      `/api/v1/practice/discard?orgId=${orgId}`,
      { lessonId: 'run-the-session' },
      TEST,
    );
    await api.dispose();
  }
});
