import { expect, test } from '@playwright/test';
import { KIOSK_COPY } from '../src/shared/copy/scan-kiosk.ts';
import { apiFrom, recentAdminApi, uid } from './helpers/api.ts';
import { makeKiosk, pairedKiosk } from './helpers/kiosk.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';
import { issueRequiredPass, testBarcode } from './helpers/profile-desk.ts';
import { readSharingQr } from './helpers/profile-qr.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('Lobby sends a protected visit to the desk and clears the private handoff on return', async ({
  browser,
  page: holder,
}) => {
  const sub = uid('lobby-holder');
  const email = `${sub}@example.test`;
  await polaris('account', {
    sub,
    email,
    name: 'Test beneficiary',
    groups: ['passbook_console'],
  });
  await signInLinkAs(holder, sub);
  await holder.goto('/auth/oidc/start?next=%2Faccount');
  await holder.waitForURL((url) => url.pathname === '/account');
  const account = await apiFrom(holder.request);
  const { org } = readSeed();
  const admin = await recentAdminApi();
  try {
    const visit = await issueRequiredPass(admin, account, org.id);
    const code = await testBarcode(admin, visit.passId);
    const kiosk = await makeKiosk(
      { ...admin, send: (method, path, body) => admin.send(method, path, body, TEST) },
      org.id,
      [visit.templateId],
      { direction: 'in', settings: { flow: 'auto', reader: 'barcode' } },
    );
    const { context, page: lobby } = await pairedKiosk(browser, kiosk.code);
    try {
      const home = lobby.getByTestId('kiosk-attract');
      await expect(home).toBeVisible();
      const scans: number[] = [];
      lobby.on('response', (response) => {
        if (response.url().endsWith('/api/v1/scan')) scans.push(response.status());
      });
      await hardwareCode(lobby, code);
      const panel = lobby.getByTestId('profile-customer');
      await expect(panel).toContainText(visit.recipient);
      await expect(panel.getByRole('button', { name: 'Rotate screen' })).toHaveCount(0);
      const handoff = lobby.waitForResponse(
        (r) => r.url().includes('/profile-checks/') && r.url().endsWith('/customer'),
      );
      await panel.getByRole('button', { name: 'Accept', exact: true }).click();
      const response = await handoff;
      expect(response.status()).toBe(200);
      const result = await response.json();
      expect(result.step).toBe('private');
      const locator: string = result.locator;
      expect(Boolean(locator)).toBe(true);
      const qr = lobby.locator('img[alt="Confirm this visit"]');
      await readSharingQr(lobby, 'visit', locator);

      // Carry the QR's locator in memory to the signed-in account on the other device.
      await holder.goto('/account');
      await holder.evaluate((value) => {
        location.hash = `visit=${value}`;
        location.reload();
      }, locator);
      await expect(holder.getByText(visit.recipient)).toBeVisible();
      await holder.getByRole('button', { name: 'Accept at the desk', exact: true }).click();
      await expect(holder.getByText('Allowed. Show this pass at the desk.')).toBeVisible();

      await panel.getByRole('button', { name: 'Done', exact: true }).click();
      const referral = lobby.getByTestId('kiosk-slate');
      await expect(referral).toContainText(KIOSK_COPY.failure.seeDesk);
      await expect(lobby.getByTestId('kiosk-ask-approval')).toHaveCount(0);
      await referral.getByTestId('kiosk-done').click();
      await expect(home).toBeVisible();
      await expect(panel).toHaveCount(0);
      await expect(qr).toHaveCount(0);
      await expect(lobby.getByTestId('kiosk-result')).toHaveCount(0);
      const text = await lobby.locator('body').textContent();
      const privateValues = [visit.recipient, visit.passId, visit.requestId, email, code, locator];
      expect(privateValues.some((value) => text?.includes(value))).toBe(false);
      expect(scans).toEqual([409]);
    } finally {
      await context.close();
    }
  } finally {
    await admin.dispose();
  }
});
