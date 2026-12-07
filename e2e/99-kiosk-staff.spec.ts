import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CUSTOMER_COPY } from '../src/shared/copy/scan-customer.ts';
import { type Api, recentAdminApi, uid } from './helpers/api.ts';
import {
  linkBadge,
  myBadge,
  setBadgesEnabled,
  setPin,
  setupPath,
  typeCode,
} from './helpers/badge-setup.ts';
import { signInHolder } from './helpers/holder.ts';
import {
  action,
  holdHotspot,
  issue,
  type KioskOptions,
  keys,
  makeKiosk,
  makeStaff,
  memberTemplate,
  openStaff,
  pairedKiosk,
} from './helpers/kiosk.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { createOrgWithRoles, readSeed } from './helpers/seed.ts';

test.describe.configure({ mode: 'serial' });

let api: Api;
let context: BrowserContext;
let page: Page;
let template: Awaited<ReturnType<typeof memberTemplate>>;
let orgId: string;
let sessionId: string;
let kioskArgs: [Api, string, string[], KioskOptions?];
let pin: string;
const BADGE_PIN = '482916';

test.beforeAll(async () => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  template = await memberTemplate(api, orgId);
  pin = (await makeStaff(api, orgId)).pin;
  kioskArgs = [api, orgId, [template.id]];
});

test.afterAll(async () => {
  await setBadgesEnabled(api, orgId, false).catch(() => undefined);
  await api?.dispose();
});

// A paired kiosk is not reloaded: a reload asks GET /scan/session, which the kiosk gate refuses
// (backlog.md, "T10 e2e, product bug" line on KIOSK_NOT_ALLOWED). Each test pairs its own kiosk.
test.beforeEach(async ({ browser }) => {
  const kiosk = await makeKiosk(...kioskArgs);
  sessionId = kiosk.session.id;
  ({ context, page } = await pairedKiosk(browser, kiosk.code));
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test.afterEach(async () => {
  await context?.close();
});

test('Get help shows the help card and Cancel returns home', async () => {
  await action(page, 'help').click();
  await expect(page.getByTestId('kiosk-help-card')).toBeVisible();
  await page.getByTestId('kiosk-help-cancel').click();
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test('a help request raised at the kiosk ends when staff mark it handled', async () => {
  await action(page, 'help').click();
  await expect(page.getByTestId('kiosk-help-card')).toBeVisible();
  const listed = () =>
    api.get<{ items: { id: string }[] }>(`/api/v1/scan-help?sessionId=${sessionId}`);
  await expect.poll(async () => (await listed()).items.length).toBe(1);
  const [request] = (await listed()).items;
  await api.send('POST', `/api/v1/scan-help/${request?.id}/resolve`, { outcome: 'handled' });
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test('a kiosk token is refused on an endpoint outside the kiosk allow-list', async () => {
  const refused = await page.evaluate(async () => {
    const res = await fetch('/api/v1/scan/roster', { credentials: 'same-origin' });
    return { status: res.status, code: ((await res.json()) as { code?: string }).code };
  });
  expect(refused).toEqual({ status: 403, code: 'KIOSK_NOT_ALLOWED' });
});

test('a wrong staff PIN is refused', async () => {
  await holdHotspot(page);
  await keys(page, pin === '000000' ? '111111' : '000000');
  await expect(page.getByTestId('kiosk-staff-pin')).toContainText('Wrong PIN');
});

test('a paused kiosk shows Back soon and refuses a pass until it is resumed', async () => {
  const memberId = uid('PAUSE').toUpperCase();
  await issue(api, orgId, template, { holder: 'Pia Lindqvist', memberId });
  await openStaff(page, pin);
  await page.getByTestId('kiosk-staff-pause').click();
  await expect(page.getByTestId('kiosk-slate')).toBeVisible();
  await hardwareCode(page, memberId);
  await expect(page.getByTestId('kiosk-result')).toHaveCount(0);
  await expect(page.getByTestId('kiosk-slate')).toContainText('Back soon');

  await openStaff(page, pin);
  await expect(page.getByTestId('kiosk-staff-pause')).toContainText('Resume');
  await page.getByTestId('kiosk-staff-pause').click();
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
  await hardwareCode(page, memberId);
  await expect(page.getByTestId('kiosk-result')).toContainText(CUSTOMER_COPY.checkedIn);
});

test('a Manager signs in with the badge and its PIN, and the staff menu unpairs the kiosk after the PIN is entered again', async ({
  browser,
}) => {
  await setBadgesEnabled(api, orgId, true);
  const memberId = uid('BADGE').toUpperCase();
  const badge = await linkBadge(api, orgId, 'live', 'manager', memberId);
  const holder = await browser.newContext();
  try {
    const portal = await holder.newPage();
    await signInHolder(portal, badge.email);
    await portal.goto(setupPath(badge.badgeId));
    await typeCode(portal, badge.setupCode);
    await portal.getByRole('button', { name: 'Next' }).click();
    await setPin(portal, BADGE_PIN);
    await expect.poll(async () => (await myBadge(portal, badge.badgeId))?.pinSet).toBe(true);
  } finally {
    await holder.close();
  }
  await holdHotspot(page);
  // The barcode carries the pass's scan code; the column holds only its digest.
  const scanCode = (
    await api.get<{ passJson: { barcodes?: { message?: string }[] } }>(
      `/api/v1/passes/${badge.passId}?orgId=${orgId}`,
    )
  ).passJson.barcodes?.[0]?.message;
  if (!scanCode) throw new Error('the badge pass has no scan code');
  await hardwareCode(page, scanCode);
  await keys(page, BADGE_PIN);
  await expect(page.getByTestId('kiosk-staff-menu')).toBeVisible();
  await page.getByTestId('kiosk-staff-exit').click();
  await expect(page.getByTestId('kiosk-staff-unpair')).toBeVisible();
  await keys(page, BADGE_PIN);
  await expect(page.getByTestId('scan-pair')).toBeVisible();
});

test('a desk-level person cannot unpair the kiosk', async () => {
  await openStaff(page, pin);
  await page.getByTestId('kiosk-staff-exit').click();
  await expect(page.getByTestId('kiosk-staff-unpair')).toBeVisible();
  await keys(page, pin);
  await expect(page.getByTestId('kiosk-staff-unpair')).toContainText('more senior');
});

test('a plan without self check-in cannot add a kiosk', async () => {
  const slug = uid('kiosk-gate').toLowerCase();
  const org = await createOrgWithRoles(api, { slug, name: slug });
  const gated = await memberTemplate(api, org.id);
  const read = () => api.get<{ revision: number }>(`/api/v1/platform/orgs/${org.id}/entitlements`);
  await api.send('PUT', `/api/v1/platform/orgs/${org.id}/entitlements`, {
    expectedRevision: (await read()).revision,
    preset: 'trial',
    overrides: {},
  });
  await expect(makeKiosk(api, org.id, [gated.id])).rejects.toThrow(/403.*FEATURE_NOT_INCLUDED/s);
});
