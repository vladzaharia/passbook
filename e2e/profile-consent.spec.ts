import { expect, test } from '@playwright/test';
import { apiFrom, recentAdminApi, uid } from './helpers/api.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';
import { issueRequiredPass, staffScanner, testBarcode } from './helpers/profile-desk.ts';
import { readSharingQr } from './helpers/profile-qr.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('a customer accepts on a shared scanner and confirms privately before admission', async ({
  browser,
  page: holder,
}) => {
  const sub = uid('consent-holder');
  await polaris('account', {
    sub,
    email: `${sub}@example.test`,
    name: 'Test beneficiary',
    groups: ['passbook_console'],
  });
  await signInLinkAs(holder, sub);
  await holder.goto('/auth/oidc/start?next=%2Faccount');
  await holder.waitForURL((url) => url.pathname === '/account');
  const admin = await recentAdminApi();
  const account = await apiFrom(holder.request);
  const { org } = readSeed();
  try {
    const visit = await issueRequiredPass(admin, account, org.id);
    const code = await testBarcode(admin, visit.passId);
    const staff = await admin.send(
      'POST',
      '/api/v1/scan-staff',
      { orgId: org.id, name: uid('Desk employee'), role: 'desk', identify: true },
      TEST,
    );
    const session = await admin.send(
      'POST',
      '/api/v1/scanning-sessions',
      {
        orgId: org.id,
        name: uid('Consent session'),
        timeZone: 'UTC',
        accepts: { templateIds: [visit.templateId] },
        settings: { staffSignIn: true, flow: 'auto', reader: 'barcode' },
      },
      TEST,
    );
    const scanner = await staffScanner(admin, browser, session.id, {
      name: staff.staff.name,
      pin: staff.pin,
    });
    try {
      const screen = scanner.page;
      const actions: number[] = [];
      screen.on('response', (response) => {
        if (response.url().endsWith('/api/v1/scan/actions')) actions.push(response.status());
      });
      await hardwareCode(screen, code);
      const panel = screen.getByTestId('profile-customer');
      await expect(panel).toBeVisible();
      const rotate = panel.getByRole('button', { name: 'Rotate screen' });
      await rotate.click();
      await expect(rotate).toHaveAttribute('aria-pressed', 'true');
      await expect(screen.locator('.profile-customer[data-rotated]')).toContainText('Accept');
      const handoff = screen.waitForResponse(
        (r) => r.url().includes('/profile-checks/') && r.url().endsWith('/customer'),
      );
      await panel.getByRole('button', { name: 'Accept', exact: true }).click();
      const response = await handoff;
      expect(response.status()).toBe(200);
      const result = await response.json();
      expect(result.step).toBe('private');
      const locator: string = result.locator;
      expect(Boolean(locator)).toBe(true);
      await readSharingQr(screen, 'visit', locator);
      expect((await screen.locator('body').textContent())?.includes(locator)).toBe(false);
      expect(actions).toEqual([409]);

      await holder.goto('/account');
      await holder.evaluate((value) => {
        location.hash = `visit=${value}`;
        location.reload();
      }, locator);
      await expect(holder.getByText(visit.recipient)).toBeVisible();
      await holder.getByRole('button', { name: 'Accept', exact: true }).click();
      await expect(holder.getByText('Allowed. Return to the scanner.')).toBeVisible();
      expect(actions).toEqual([409]);

      await panel.getByRole('button', { name: 'Done', exact: true }).click();
      const opened = screen.waitForResponse(
        (r) => r.url().includes('/profile-checks/') && r.url().endsWith('/view'),
      );
      await screen.getByRole('button', { name: 'Check details', exact: true }).click();
      expect((await opened).status()).toBe(200);
      const review = screen.getByRole('region', { name: 'Check details' });
      await expect(review).toContainText('Alex Example');
      const admission = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/actions'));
      await review.getByRole('button', { name: 'Match', exact: true }).click();
      const admitted = await admission;
      expect(admitted.status()).toBe(200);
      expect(await admitted.json()).toMatchObject({ kind: 'ok' });
      await expect(screen.getByTestId('scan-result')).toBeVisible();
      expect(actions).toEqual([409, 200]);
      await expect(screen.locator('.profile-customer[data-rotated]')).toHaveCount(0);
    } finally {
      await scanner.context.close();
    }
  } finally {
    await admin.dispose();
  }
});
