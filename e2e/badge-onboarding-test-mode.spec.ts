import { expect, test } from '@playwright/test';
import { type Api, recentAdminApi } from './helpers/api.ts';
import {
  linkBadge,
  myBadge,
  setBadgesEnabled,
  setPin,
  setupPath,
  typeCode,
} from './helpers/badge-setup.ts';
import { signInHolder } from './helpers/holder.ts';
import { readSeed } from './helpers/seed.ts';

// BO15: a Test badge runs the whole wizard and the PIN step is a dry run (badge onboarding design, section 2, Test mode).
test.use({ viewport: { width: 390, height: 844 } });

let admin: Api;
const orgId = () => readSeed().org.id;

test.beforeAll(async () => {
  admin = await recentAdminApi();
  await setBadgesEnabled(admin, orgId(), true);
});

test.afterAll(async () => {
  await setBadgesEnabled(admin, orgId(), false);
  await admin.dispose();
});

test('a Test badge dry run says the PIN is not saved and writes nothing', async ({ page }) => {
  const badge = await linkBadge(admin, orgId(), 'test');
  await signInHolder(page, badge.email);
  await page.goto(setupPath(badge.badgeId));
  await expect(page.getByRole('heading', { name: 'Type the code' })).toBeVisible();
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '482916');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
  await expect(page.getByText('Test badge. PIN not saved.')).toBeVisible();
  const mine = await myBadge(page, badge.badgeId);
  expect(mine?.mode).toBe('test');
  expect(mine?.pinSet).toBe(false);
  // Nothing was spent: the same code runs the dry run again.
  await page.goto(setupPath(badge.badgeId));
  await typeCode(page, badge.setupCode);
  await page.getByRole('button', { name: 'Next' }).click();
  await setPin(page, '739104');
  await expect(page.getByRole('heading', { name: 'Add to Wallet' })).toBeVisible();
});
