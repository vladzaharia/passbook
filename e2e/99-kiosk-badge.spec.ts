import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CUSTOMER_COPY } from '../src/shared/copy/scan-customer.ts';
import { BADGE_IN_COPY } from '../src/shared/copy/staff-sheet.ts';
import { type Api, GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { setBadgesEnabled } from './helpers/badge-setup.ts';
import { cloneEdited, holdHotspot, keys, makeKiosk, pairedKiosk } from './helpers/kiosk.ts';
import { type PinnedBadge, pinnedBadge, refuseAtDesk } from './helpers/kiosk-badge.ts';
import { d1 } from './helpers/platform-root.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';

test.describe.configure({ mode: 'serial' });

const MANAGER_PIN = '482916';
const DOOR_PIN = '735104';
const A = BADGE_IN_COPY.approve;

let api: Api;
let context: BrowserContext;
let page: Page;
let template: Awaited<ReturnType<typeof cloneEdited>>;
let orgId: string;
let deviceId: string;
let manager: PinnedBadge;
let door: PinnedBadge;

test.beforeAll(async ({ browser }) => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  // The refusal Admit anyway can lift: the action's own once-only repeat, not an entry rule (a `single` session is refused for good).
  template = await cloneEdited(api, orgId, GENERIC_BLUEPRINT, uid('Kiosk member'), (m) => {
    for (const b of m.bindings)
      if (b.to?.barcode !== undefined && b.to.prop === 'message') b.value = '{{memberId}}';
    m.inputs.properties.email = { type: 'string', 'x-label': 'Email', maxLength: 120 };
    m.scan.actions = [{ id: 'enter', label: 'Check in', kind: 'check_in', repeat: 'once' }];
  });
  await setBadgesEnabled(api, orgId, true);
  manager = await pinnedBadge(browser, api, orgId, 'manager', MANAGER_PIN);
  door = await pinnedBadge(browser, api, orgId, 'door', DOOR_PIN);
});

test.afterAll(async () => {
  try {
    await setBadgesEnabled(api, orgId, false);
  } finally {
    await api?.dispose();
  }
});

// Each test pairs its own kiosk: a paired kiosk is not reloaded (see 99-kiosk-staff.spec.ts).
test.beforeEach(async ({ browser }) => {
  const kiosk = await makeKiosk(api, orgId, [template.id]);
  deviceId = kiosk.device.id;
  ({ context, page } = await pairedKiosk(browser, kiosk.code));
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
});

test.afterEach(async () => {
  await context?.close();
});

const admits = () =>
  d1<{ n: number }>(
    `SELECT COUNT(*) AS n FROM audit_log WHERE org_id = '${orgId}' AND action = 'scan.kiosk.admit' AND target_id = '${deviceId}'`,
  )[0]?.n;

/** A refused member read, then the manager's badge and PIN: the review sheet is up. */
async function reviewSheet() {
  await refuseAtDesk(page, api, orgId, template, 'Ines Moreau');
  await expect(page.getByTestId('kiosk-slate')).toBeVisible();
  await hardwareCode(page, manager.scanCode);
  await expect(page.getByTestId('kiosk-approve-pin')).toBeVisible();
  await keys(page, MANAGER_PIN);
  await expect(page.getByTestId('kiosk-approve')).toBeVisible();
}

test('a refused scan, the manager badge and PIN, then Admit anyway admits the guest once', async () => {
  await reviewSheet();
  await expect(page.getByTestId('kiosk-approve-guest')).toContainText(A.reason.already_done);
  await page.getByTestId('kiosk-approve-admit').click();
  await expect(page.getByTestId('kiosk-result')).toContainText(CUSTOMER_COPY.checkedIn);
  expect(admits()).toBe(1);
});

test('Cancel on the review sheet admits nobody', async () => {
  await reviewSheet();
  await page.getByTestId('kiosk-approve-cancel').click();
  await expect(page.getByTestId('kiosk-approve')).toHaveCount(0);
  await expect(page.getByTestId('kiosk-result')).toHaveCount(0);
  expect(admits()).toBe(0);
});

test('a grant that ended before the tap says to scan the badge again and admits nobody', async () => {
  await reviewSheet();
  d1(
    `UPDATE scan_badge_challenges SET created_at = 1, expires_at = 2 WHERE org_id = '${orgId}' AND scanner_id = '${deviceId}'`,
  );
  await page.getByTestId('kiosk-approve-admit').click();
  await expect(page.getByTestId('kiosk-approve')).toContainText(A.stale);
  await expect(page.getByTestId('kiosk-approve-admit')).toBeDisabled();
  expect(admits()).toBe(0);
});

test('a wrong personal PIN on the unpair step keeps the Lobby paired', async () => {
  await holdHotspot(page);
  await hardwareCode(page, manager.scanCode);
  await keys(page, MANAGER_PIN);
  await expect(page.getByTestId('kiosk-staff-menu')).toBeVisible();
  await page.getByTestId('kiosk-staff-exit').click();
  await expect(page.getByTestId('kiosk-staff-unpair')).toBeVisible();
  await keys(page, MANAGER_PIN === '000000' ? '111111' : '000000');
  await expect(page.getByTestId('kiosk-staff-unpair')).toContainText('Wrong PIN');
  await expect(page.getByTestId('scan-pair')).toHaveCount(0);
});

test('a door-level badge with its own PIN cannot unpair the Lobby', async () => {
  await holdHotspot(page);
  await hardwareCode(page, door.scanCode);
  await keys(page, DOOR_PIN);
  await expect(page.getByTestId('kiosk-staff-menu')).toBeVisible();
  await page.getByTestId('kiosk-staff-exit').click();
  await keys(page, DOOR_PIN);
  await expect(page.getByTestId('kiosk-staff-unpair')).toContainText('more senior');
  await expect(page.getByTestId('scan-pair')).toHaveCount(0);
});
