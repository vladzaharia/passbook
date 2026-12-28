import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { sharingPolicyFixture } from '../src/worker/modules/passes/profile-policies-test-fixture.ts';
import { decodePng } from '../tools/lib/png.ts';
import { type Api, GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { continueWithEmail } from './helpers/holder.ts';
import { cloneEdited, issue } from './helpers/kiosk.ts';
import { apiSignedInAs, polaris, signInLinkAs } from './helpers/polaris.ts';
import { staffScanner, testBarcode } from './helpers/profile-desk.ts';
import { hardwareCode } from './helpers/scan-input.ts';
import { readSeed } from './helpers/seed.ts';
import { stubTurnstile } from './helpers/turnstile.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

async function issueReceiptPass(admin: Api, holder: Api, orgId: string) {
  const { user } = await holder.get<{ user: { id: string; primaryEmail: string } }>(
    '/api/v1/session',
  );
  const policy = {
    ...sharingPolicyFixture,
    policyId: uid('policy'),
    familyId: uid('family'),
    recipientId: uid('recipient'),
    recipient: uid('Receipt issuer'),
    purpose: 'visit_receipt',
    channel: 'email_delivery',
    assurance: 'endpoint',
    audienceId: 'beneficiary',
    audience: 'Beneficiary',
    outputs: ['email'],
    allowedRequired: [false],
    allowedAskAt: ['first_scan'],
  };
  await admin.send('POST', `/api/v1/templates/profile-policies?orgId=${orgId}`, policy, TEST);
  const template = await cloneEdited(
    admin,
    orgId,
    GENERIC_BLUEPRINT,
    uid('Receipt day pass'),
    (manifest) => {
      manifest.scan = {
        ...manifest.scan,
        actions: [{ id: 'check_in', kind: 'check_in', label: 'Check in' }],
        profileChecks: [
          { policyId: policy.policyId, policyVersion: 1, askAt: 'first_scan', required: false },
        ],
      } as typeof manifest.scan;
    },
    'test',
  );
  const pass = await issue(
    admin,
    orgId,
    template,
    { holder: uid('Guest'), memberId: uid('GUEST').toUpperCase() },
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
  const expectedUserId = user.id;
  await holder.send('POST', `${path}/test-enrollment`, { expectedUserId, optIn: true });
  await holder.send('POST', `${path}/beneficiaries`, {
    mode: 'test',
    beneficiarySlot: 'self',
    expectedUserId,
    ownerGeneration: expectedOwnerGeneration,
  });
  const { items } = await holder.get<{ items: { requestId: string; state: string }[] }>(
    `/api/v1/me/profile/sharing?passId=${pass.id}`,
  );
  expect(items.map((item) => item.state)).toEqual(['upcoming']);
  const request = items[0];
  if (!request) throw new Error('Missing Test receipt request');
  return {
    passId: pass.id,
    templateId: template.id,
    requestId: request.requestId,
    recipient: policy.recipient,
  };
}

test('a signed-out visitor can open the exact pending receipt after Polaris ID sign-in', async ({
  browser,
  page,
}) => {
  const wasm = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm');
  await prepareZXingModule({
    overrides: { wasmBinary: readFileSync(wasm).buffer as ArrayBuffer },
    fireImmediately: true,
  });
  const sub = uid('receipt-holder');
  const email = `${sub}@example.test`;
  await polaris('account', { sub, email, name: 'Test beneficiary', groups: ['passbook_console'] });
  const admin = await recentAdminApi();
  let holder: Api | undefined;
  try {
    holder = await apiSignedInAs(sub, '/account');
    const { org } = readSeed();
    const visit = await issueReceiptPass(admin, holder, org.id);
    const code = await testBarcode(admin, visit.passId);
    const staff = await admin.send(
      'POST',
      '/api/v1/scan-staff',
      { orgId: org.id, name: uid('Staff'), role: 'desk' },
      TEST,
    );
    const session = await admin.send(
      'POST',
      '/api/v1/scanning-sessions',
      {
        orgId: org.id,
        name: uid('Receipt session'),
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
    let locator: string;
    let destination: string;
    try {
      const screen = scanner.page;
      const checkedIn = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/actions'));
      await hardwareCode(screen, code);
      const response = await checkedIn;
      expect(response.status()).toBe(200);
      const outcome = await response.json();
      expect(outcome.kind).toBe('ok');
      expect(outcome.receiptOffer).toBe(true);
      expect(outcome.replay).not.toBe(true);
      locator = outcome.receiptLocator;
      expect(/^[0-9a-f]{32}$/.test(locator)).toBe(true);
      await screen.getByRole('button', { name: 'Visit receipt', exact: true }).click();
      const qr = screen.locator('img[alt="Open your account for a visit receipt"]');
      await expect(qr).toBeVisible();
      await qr.evaluate((image: HTMLImageElement) => image.decode());
      const tile = screen.locator('.scan-receipt-offer .wl-sign-qr');
      const image = decodePng(await tile.screenshot());
      const quiet = await tile.evaluate((box) => {
        const style = getComputedStyle(box);
        return { ground: style.backgroundColor, space: parseFloat(style.paddingLeft) };
      });
      expect(quiet.ground).toBe('rgb(255, 255, 255)');
      expect(quiet.space).toBeGreaterThanOrEqual(Math.floor(image.width / 10));
      const [hit] = await readBarcodes(
        {
          data: new Uint8ClampedArray(image.data),
          width: image.width,
          height: image.height,
          colorSpace: 'srgb',
        },
        { formats: ['QRCode'], tryHarder: true },
      );
      if (!hit) throw new Error('The visit receipt code could not be read.');
      destination = hit.text;
      expect(destination === new URL(`/account#receipt=${locator}`, screen.url()).href).toBe(true);
      const visible = (await screen.locator('body').textContent()) ?? '';
      const privateValues = [email, locator, visit.recipient, visit.requestId];
      expect(privateValues.some((value) => visible.includes(value))).toBe(false);
      expect(JSON.stringify(outcome).includes(email)).toBe(false);
    } finally {
      await scanner.context.close();
    }

    await stubTurnstile(page);
    await signInLinkAs(page, sub);
    // The QR is opened in a fresh browser tab. Keep its reference out of the sign-in destination.
    await page.goto(destination);
    await page.waitForURL((url) => url.pathname === '/login');
    expect(new URL(page.url()).searchParams.get('next') === '/account').toBe(true);
    expect(page.url().includes(locator)).toBe(false);
    const preview = page.waitForResponse((r) => r.url().endsWith('/sharing/receipt/preview'));
    await continueWithEmail(page, email);
    await page.waitForURL((url) => url.pathname === '/account');
    expect(page.url().includes(locator)).toBe(false);
    const selected = await preview;
    expect(selected.status()).toBe(200);
    const item = await selected.json();
    expect(item.requestId === visit.requestId && item.passId === visit.passId).toBe(true);
    expect(item.state).toBe('pending');
    const details = page.getByRole('region', { name: 'Sharing details' });
    await expect(details).toContainText(visit.recipient);
    await expect(details).toBeFocused();
    await expect(details.getByRole('heading', { name: visit.recipient })).toBeInViewport();
    await expect(details).toContainText('Visit receipt');
    await expect(details).toContainText('Optional');
    await expect(details.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
    await expect(details.getByRole('button', { name: 'Decline', exact: true })).toBeVisible();
    const after = await holder.get<{ state: string }>(
      `/api/v1/me/profile/sharing/${visit.requestId}`,
    );
    expect(after.state).toBe('pending');
  } finally {
    await holder?.dispose();
    await admin.dispose();
  }
});
