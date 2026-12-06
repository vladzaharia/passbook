import { expect, type Page, test } from '@playwright/test';
import { type Api, recentAdminApi } from './helpers/api.ts';
import {
  addBadgeToWallet,
  expireSetupCode,
  type LinkedBadge,
  linkBadge,
  myBadge,
  newSetupCode,
  setBadgesEnabled,
  setPin,
  setupPath,
  typeCode,
} from './helpers/badge-setup.ts';
import { signInHolder } from './helpers/holder.ts';
import { nextMailMatching, snapshotMail } from './helpers/mail.ts';
import { readSeed } from './helpers/seed.ts';

// BO15: the holder's badge set-up wizard, from the admin's link to the Done step (badge onboarding design, section 3).
test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 390, height: 844 } });

const orgId = () => readSeed().org.id;
let admin: Api;

test.beforeAll(async () => {
  admin = await recentAdminApi();
  await setBadgesEnabled(admin, orgId(), true);
});

test.afterAll(async () => {
  await setBadgesEnabled(admin, orgId(), false);
  await admin.dispose();
});

/** A Live badge, its invite mail, and the holder signed in on the page's phone. */
async function linked(page: Page): Promise<LinkedBadge> {
  const badge = await linkBadge(admin, orgId());
  await signInHolder(page, badge.email);
  expect(badge.setupCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
  return badge;
}

test('the invite mail links the setup route and carries no code', async ({ page }) => {
  const before = snapshotMail();
  const badge = await linkBadge(admin, orgId());
  const mail = await nextMailMatching(before, /Set up your staff badge/);
  expect(mail).toContain(`/account/badges/setup?badge=${badge.badgeId}`);
  expect(mail).not.toContain(badge.setupCode);
  expect(mail).not.toContain(badge.setupCode.replace('-', ''));
  await signInHolder(page, badge.email);
  const link = mail.match(/https?:\/\/[^\s"'<>]+\/account\/badges\/setup\?badge=[\w-]+/)?.[0];
  expect(link).toBeTruthy();
  const url = new URL(link ?? '');
  await page.goto(`${url.pathname}${url.search}`);
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
});

test('a typed code and a new PIN set the badge, and Done says what is missing', async ({
  page,
}) => {
  const badge = await linked(page);
  await page.goto(setupPath(badge.badgeId));
  // Nothing is claimed-pending, so the wizard opens at the first unmet step: the code.
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
  // Next refuses an empty code.
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('8 characters.')).toBeVisible();
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a PIN' })).toBeVisible();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  expect((await myBadge(page, badge.badgeId))?.pinSet).toBe(true);
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Get the app' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByRole('heading', { name: 'Almost there' })).toBeVisible();
  // Not in Wallet yet, so one row offers Fix and the PIN row does not.
  await expect(page.getByRole('button', { name: 'Fix' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Badge setup' })).toHaveCount(0);
});

test('adding the pass to Wallet completes every step and Done says the badge is ready', async ({
  page,
}) => {
  const badge = await linked(page);
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  await addBadgeToWallet(admin, badge);
  await page.reload();
  // PIN and Wallet are met, so a return lands on Done.
  await expect(page.getByRole('heading', { name: 'Badge ready' })).toBeVisible();
  // The app step is Fix-able from Done; opening it counts it as seen.
  await page.getByRole('button', { name: 'Fix' }).click();
  await expect(page.getByRole('heading', { name: 'Get the app' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Badge ready' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Fix' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForURL((u) => u.pathname === '/');
  await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Badge setup' })).toHaveCount(0);
});

test('a return after the PIN and before Wallet resumes at the Wallet step', async ({ page }) => {
  const badge = await linked(page);
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  await addBadgeToWallet(admin, badge);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Badge ready' })).toBeVisible();
});

test('the card QR fragment prefills the code and skips its step', async ({ page }) => {
  const badge = await linked(page);
  await page.goto(`${setupPath(badge.badgeId)}#setupCode=${badge.setupCode}`);
  // The fragment is gone from the address bar once read, and the held code skips its own step.
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  await expect(page.getByRole('heading', { name: 'Pick a PIN' })).toBeVisible();
  await setPin(page, '739104');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
});

test('leaving before the PIN saves nothing and the same code still works on return', async ({
  page,
}) => {
  const badge = await linked(page);
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a PIN' })).toBeVisible();
  await page.goto('/');
  expect((await myBadge(page, badge.badgeId))?.pinSet).toBe(false);
  // Back in: resumed at the first unmet step, which is the code (it is never kept).
  await page.goto(setupPath(badge.badgeId));
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '615283');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  // Finished onboarding resumes at the end, not the start.
  await page.goto(setupPath(badge.badgeId));
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
});

test('a wrong code returns to the code step and the right one then works', async ({ page }) => {
  const badge = await linked(page);
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, 'ZZZZ-ZZZZ');
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
  await expect(page.getByText('Code not valid.')).toBeVisible();
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
});

test('an expired code is refused, and New code from the admin works', async ({ page }) => {
  const badge = await linked(page);
  expireSetupCode(badge.badgeId);
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByText('Code expired. Ask an admin for a new one.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
  expect((await myBadge(page, badge.badgeId))?.pinSet).toBe(false);
  const fresh = await newSetupCode(admin, badge);
  expect(fresh).not.toBe(badge.setupCode);
  await typeCode(page, fresh);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
});

test('Not me tells the admins and puts the badge in review', async ({ page, browser }) => {
  const badge = await linked(page);
  await page.goto(`${setupPath(badge.badgeId)}#setupCode=${badge.setupCode}`);
  await setPin(page, '482916');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  const before = snapshotMail();
  await page.getByRole('button', { name: 'Not me' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Not me', exact: true }).click();
  await expect(page.getByText('We told your admins.')).toBeVisible();
  const detail = await admin.get(
    `/api/v1/scan-staff/${badge.staffId}/badges/${badge.badgeId}?orgId=${badge.orgId}`,
  );
  expect(detail.onboarding.review).toBe(true);
  // The admins are mailed, naming the person.
  const alert = await nextMailMatching(before, new RegExp(`${badge.staffName}.*not theirs`, 's'));
  expect(alert).toContain(badge.staffName);
  // The Console staff row carries the Review chip.
  const adminCtx = await browser.newContext({ storageState: 'e2e/.auth/admin.json' });
  try {
    const adminPage = await adminCtx.newPage();
    await adminPage.goto(`/admin/scanning?orgId=${badge.orgId}&tab=staff`);
    await adminPage.getByPlaceholder('Search staff').fill(badge.staffName);
    const chip = adminPage.getByTestId(`staff-row-${badge.staffId}`).locator('[data-badge-state]');
    await expect(chip).toHaveText('Review');
  } finally {
    await adminCtx.close();
  }
});
