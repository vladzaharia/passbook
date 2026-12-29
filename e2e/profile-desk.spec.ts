import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { apiFrom, recentAdminApi, uid } from './helpers/api.ts';
import { setBadgesEnabled } from './helpers/badge-setup.ts';
import { deviceCall, grantFeatures } from './helpers/bl20.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';
import {
  allowDesk,
  claimNeutralCall,
  expectSingleSkip,
  issueRequiredPass,
  managerBadge,
  staffScanner,
  testBarcode,
} from './helpers/profile-desk.ts';
import { readSharingQr } from './helpers/profile-qr.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

for (const choice of ['skip once', 'ask again', 'no identify permission'] as const) {
  test(`a declined visit requires a manager and private confirmation • ${choice}`, async ({
    browser,
    page: holder,
  }) => {
    const reset = choice !== 'skip once';
    // Each journey gets its own beneficiary, including the two rate-limited desk operations.
    const sub = uid('desk-holder');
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
    const contexts: BrowserContext[] = [];
    try {
      await grantFeatures(admin, org.id, ['scanning.approvals']);
      await setBadgesEnabled(admin, org.id, true);
      const visit = await issueRequiredPass(admin, account, org.id);
      const code = await testBarcode(admin, visit.passId);
      const staff = await admin.send(
        'POST',
        '/api/v1/scan-staff',
        {
          orgId: org.id,
          name: uid('Desk employee'),
          role: 'desk',
          identify: choice === 'ask again',
        },
        TEST,
      );
      const manager = await managerBadge(admin, browser, org.id);
      await allowDesk(admin, org.id, staff.staff.id, reset);
      await allowDesk(admin, org.id, manager.staffId, reset);
      const session = await admin.send(
        'POST',
        '/api/v1/scanning-sessions',
        {
          orgId: org.id,
          name: uid('Staff session'),
          timeZone: 'UTC',
          accepts: { templateIds: [visit.templateId] },
          settings: { staffSignIn: true, flow: 'auto', reader: 'barcode' },
        },
        TEST,
      );
      const desk = await staffScanner(admin, browser, session.id, {
        name: staff.staff.name,
        pin: staff.pin,
      });
      contexts.push(desk.context);
      const other = await staffScanner(admin, browser, session.id, manager);
      contexts.push(other.context);
      const screen = desk.page;
      const actions: number[] = [];
      screen.on('response', (response) => {
        if (response.url().endsWith('/api/v1/scan/actions')) actions.push(response.status());
      });
      const initial = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/actions'));
      await hardwareCode(screen, code);
      const original = (await initial).request().postDataJSON();
      await expect(screen.getByTestId('profile-customer')).toBeVisible();
      const stop = screen.waitForResponse(
        (r) => r.url().includes('/profile-checks/') && r.url().endsWith('/customer'),
      );
      await button(screen, 'Decline').click();
      expect(await (await stop).json()).toEqual({ step: 'stopped' });
      await expect(screen.getByRole('heading', { name: 'Desk review' })).toBeVisible();
      expect(actions).toEqual([409]);
      const sent = screen.waitForResponse((r) => r.url().endsWith('/profile-referrals/exchange'));
      await screen
        .getByRole('dialog', { name: 'Desk review' })
        .getByRole('button', { name: 'Call manager' })
        .click();
      expect((await sent).status()).toBe(200);
      await claimNeutralCall(other.page, [visit.passId, visit.requestId, visit.recipient, code]);
      expect(actions).toEqual([409]);
      const pending = await account.get<{ state: string }>(
        `/api/v1/me/profile/sharing/${visit.requestId}`,
      );
      expect(['upcoming', 'pending']).toContain(pending.state);
      const current = await deviceCall<{
        badges?: boolean;
        staff?: { role: string };
        levels?: { signIn: string; approve: string };
      }>(screen, 'GET', '/session');
      expect(current.status).toBe(200);
      expect(current.body.staff?.role).toBe('desk');
      expect(
        current.body.badges,
        'The Test staff session must advertise the enabled badge policy',
      ).toBe(true);
      expect(current.body.levels).toEqual({ signIn: 'medium', approve: 'medium' });
      await button(screen, 'Manager badge').click();
      const summary = screen.getByTestId('scan-override-summary');
      await expect(summary).toContainText('one pass review');
      await expect(summary).not.toContainText(visit.recipient);
      await hardwareCode(screen, manager.code);
      await expect(screen.getByTestId('scan-override-pin')).toBeVisible();
      for (const digit of manager.pin) await button(screen, digit).click();
      await expect(screen.getByText('Scan the same pass')).toBeVisible();
      await hardwareCode(screen, code);
      const challenged = screen.waitForResponse((r) => r.url().endsWith('/profile-desk/challenge'));
      await button(screen, 'Get customer confirmation').click();
      const { locator } = await (await challenged).json();
      await readSharingQr(screen, 'desk', locator);
      expect((await screen.locator('body').textContent())?.includes(locator)).toBe(false);
      await button(screen, 'Check confirmation').click();
      await expect(screen.getByText('Waiting for confirmation.')).toBeVisible();
      expect(actions).toEqual([409]);

      // The customer scans this QR on their own device. Keep the locator in memory only.
      await holder.goto('/account');
      await holder.evaluate((value) => {
        location.hash = `desk=${value}`;
        location.reload();
      }, locator);
      const request = holder.getByRole('listitem').filter({ hasText: visit.recipient });
      await request.getByRole('button', { name: 'Review' }).click();
      await button(holder, 'Review desk').click();
      await expect(holder.getByText(`${session.name} · ${desk.name}`)).toBeVisible();
      await button(holder, 'Confirm desk').click();
      await expect(holder.getByText('Desk confirmed')).toBeVisible();
      expect(actions).toEqual([409]);

      await button(screen, 'Check confirmation').click();
      await expect(button(screen, 'Add to this card only')).toHaveCount(0);
      let confirm = button(screen, 'Skip once');
      if (reset) {
        await expect(button(screen, 'Ask again')).toBeVisible();
        await expect(button(screen, 'Skip once')).toHaveCount(0);
        await button(screen, 'Ask again').click();
        await expect(button(screen, 'Check request')).toBeVisible();
        expect(actions).toEqual([409]);

        await button(holder, 'Check for request').click();
        await button(holder, 'Allow for this visit').click();
        await expect(holder.getByText('Continue with staff')).toBeVisible();
        expect(actions).toEqual([409]);

        await button(screen, 'Check request').click();
        const review = screen.getByRole('region', { name: 'Check details' });
        if (choice === 'no identify permission') {
          await expect(screen.getByText('You cannot review here.')).toBeVisible();
          await expect(review).toHaveCount(0);
          await expect(screen.getByText('Alex Example')).toHaveCount(0);
          expect(actions).toEqual([409]);
          return;
        }
        await expect(review).toContainText('Alex Example');
        confirm = review.getByRole('button', { name: 'Match', exact: true });
      } else {
        await expect(confirm).toBeVisible();
        await expect(button(screen, 'Ask again')).toHaveCount(0);
      }
      const admission = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/actions'));
      await confirm.click();
      const response = await admission;
      const submitted = response.request().postDataJSON();
      expect(submitted.actionId).toBe('check_in');
      expect(submitted.idempotencyKey === original.idempotencyKey).toBe(true);
      expect(Boolean(submitted.continuation)).toBe(true);
      expect(submitted.input?.method).toBe('wedge');
      expect(submitted.input?.code === code).toBe(true);
      const result = await response.json();
      const failure = /^[A-Z_]+$/.test(result.code) ? result.code : 'No error code';
      expect(response.status(), failure).toBe(200);
      expect(result.kind).toBe('ok');
      expect(Boolean(result.scanId)).toBe(true);
      expect(result.replay).not.toBe(true);
      await expect(screen.getByTestId('scan-result')).toBeVisible();
      expect(actions).toEqual([409, 200]);
      await expect(screen.getByTestId('scan-result')).not.toContainText('Alex Example');
      if (!reset) expectSingleSkip(visit.passId);
      const receipts = await deviceCall<{ items: unknown[] }>(
        other.page,
        'GET',
        '/approvals/receipts',
      );
      expect(receipts.status).toBe(200);
      expect(receipts.body.items).toMatchObject([
        {
          outcome: 'used',
          passLabel: null,
          summary: {
            action: 'one pass review',
            profileActionId: 'check_in',
            holder: null,
            reason: null,
          },
        },
      ]);
      const text = JSON.stringify(receipts.body);
      expect(
        [visit.passId, visit.requestId, visit.recipient, code, locator].some((v) =>
          text.includes(v),
        ),
      ).toBe(false);
      const after = await account.get<{ state: string }>(
        `/api/v1/me/profile/sharing/${visit.requestId}`,
      );
      expect(after.state).toBe(pending.state);
    } finally {
      await Promise.all(contexts.map((context) => context.close()));
      await setBadgesEnabled(admin, org.id, false);
      await admin.dispose();
    }
  });
}
