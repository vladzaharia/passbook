import { expect, type Page, test } from '@playwright/test';
import { sharingPolicyFixture } from '../src/worker/modules/passes/profile-policies-test-fixture.ts';
import { type Api, apiFrom, GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { cloneEdited, issue } from './helpers/kiosk.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';
import { staffScanner, testBarcode } from './helpers/profile-desk.ts';
import { readSharingQr } from './helpers/profile-qr.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function issueRepeatPass(admin: Api, holder: Api, orgId: string) {
  const { user } = await holder.get<{ user: { id: string; primaryEmail: string } }>(
    '/api/v1/session',
  );
  const recipient = uid('Staff review');
  const policy = {
    ...sharingPolicyFixture,
    policyId: uid('policy'),
    familyId: uid('family'),
    recipientId: uid('recipient'),
    recipient,
    use: 'ongoing',
    updates: 'follow_updates',
    history: 'permitted_names',
    retention: 'Through expiry',
  };
  await admin.send('POST', `/api/v1/templates/profile-policies?orgId=${orgId}`, policy, TEST);
  const template = await cloneEdited(
    admin,
    orgId,
    GENERIC_BLUEPRINT,
    uid('Attended day pass'),
    (manifest) => {
      manifest.scan = {
        ...manifest.scan,
        actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in', repeat: 'always' }],
        profileChecks: [
          { policyId: policy.policyId, policyVersion: 1, askAt: 'first_scan', required: true },
        ],
      } as typeof manifest.scan;
    },
    'test',
  );
  const pass = await issue(
    admin,
    orgId,
    template,
    { holder: uid('Private guest'), memberId: uid('GUEST').toUpperCase() },
    user.primaryEmail,
    'test',
    null,
  );
  const { expectedOwnerGeneration } = await admin.send(
    'GET',
    `/api/v1/passes/${pass.id}/profile-policies`,
    undefined,
    TEST,
  );
  const path = `/api/v1/me/profile/passes/${pass.id}`;
  await holder.send('POST', `${path}/test-enrollment`, { expectedUserId: user.id, optIn: true });
  await holder.send('POST', `${path}/beneficiaries`, {
    mode: 'test',
    beneficiarySlot: 'self',
    expectedUserId: user.id,
    ownerGeneration: expectedOwnerGeneration,
  });
  const { items } = await holder.get<{ items: { passId: string; requestId: string }[] }>(
    '/api/v1/me/profile/sharing',
  );
  const item = items.find((row) => row.passId === pass.id);
  if (!item) throw new Error('Missing required Test request');
  return {
    passId: pass.id,
    requestId: item.requestId,
    recipient,
    templateId: template.id,
    userId: user.id,
  };
}

async function confirmPrivately(screen: Page, holder: Page, recipient: string) {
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

  await holder.goto('/account');
  await holder.evaluate((value) => {
    location.hash = `visit=${value}`;
    location.reload();
  }, locator);
  await expect(holder.getByText(recipient)).toBeVisible();
  await holder.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(holder.getByText('Allowed. Return to the scanner.')).toBeVisible();

  await panel.getByRole('button', { name: 'Done', exact: true }).click();
}

async function openReview(screen: Page) {
  await screen.getByRole('button', { name: 'Check details', exact: true }).click();
  return screen.getByRole('region', { name: 'Check details' });
}

async function admit(screen: Page) {
  const review = screen.getByRole('region', { name: 'Check details' });
  const admission = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/actions'));
  await review.getByRole('button', { name: 'Match', exact: true }).click();
  const admitted = await admission;
  expect(admitted.status()).toBe(200);
  expect(await admitted.json()).toMatchObject({ kind: 'ok' });
  await expect(screen.getByTestId('scan-result')).toBeVisible();

  await expect(review).toHaveCount(0);
}

test('a second reader at the same site reveals the previous Test name only on request', async ({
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
    const visit = await issueRepeatPass(admin, account, org.id);
    const code = await testBarcode(admin, visit.passId);
    const staff = await admin.send(
      'POST',
      '/api/v1/scan-staff',
      { orgId: org.id, name: uid('Desk employee'), role: 'desk', identify: true },
      TEST,
    );
    const zone = await admin.send('POST', '/api/v1/scan-zones', {
      orgId: org.id,
      name: uid('History site'),
      key: uid('history'),
    });
    const session = await admin.send(
      'POST',
      '/api/v1/scanning-sessions',
      {
        orgId: org.id,
        name: uid('Consent session'),
        timeZone: 'UTC',
        accepts: { templateIds: [visit.templateId] },
        settings: {
          staffSignIn: true,
          flow: 'auto',
          reader: 'barcode',
          profileHistoryZoneId: zone.id,
        },
      },
      TEST,
    );

    const reader = () =>
      staffScanner(admin, browser, session.id, {
        name: staff.staff.name,
        pin: staff.pin,
      });
    const first = await reader();
    try {
      await hardwareCode(first.page, code);
      await confirmPrivately(first.page, holder, visit.recipient);
      const review = await openReview(first.page);
      await expect(review).toContainText('Alex Example');
      await expect(review.getByRole('button', { name: 'Name changed' })).toHaveCount(0);
      await admit(first.page);
    } finally {
      await first.context.close();
    }

    const path = `/api/v1/me/profile/sharing/${visit.requestId}`;
    const notice = await account.get(path);
    expect(notice.state).toBe('approved');
    const updated = await account.send('POST', `${path}/sample`, {
      expectedUserId: visit.userId,
      expectedRevision: notice.revision,
      sampleRevision: notice.sample.revision,
    });
    expect(updated.sample.revision).toBe(notice.sample.revision + 1);

    const second = await reader();
    try {
      const screen = second.page;
      await hardwareCode(screen, code);
      const review = await openReview(screen);
      await expect(review).toContainText('Alex Sample');
      const changed = review.getByRole('button', { name: 'Name changed' });
      await expect(changed).toBeVisible();
      await expect(screen.locator('body')).not.toContainText('Alex Example');
      await changed.click();
      await expect(review).toContainText('Previous name');
      await expect(review).toContainText('Alex Example');
      await admit(screen);
      await expect(screen.locator('body')).not.toContainText(/Alex (Example|Sample)/);
    } finally {
      await second.context.close();
    }
  } finally {
    await admin.dispose();
  }
});
