import { randomBytes } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import type { GuestAllowancePage } from '../src/shared/contracts/scan-guest-allowances.ts';
import type { NativeBridge } from '../src/web/scan/platform/page-bridge.ts';
import { GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { deviceCall, signInAs, uuidv7 } from './helpers/bl20.ts';
import { cloneEdited } from './helpers/kiosk.ts';
import { pairScanner } from './helpers/pair.ts';
import { testBarcode } from './helpers/profile-desk.ts';
import { participant, selectParty } from './helpers/profile-party.ts';
import { readSeed } from './helpers/seed.ts';
import { TEST } from './helpers/wallets.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

// The staff runtime does not yet pass keyboard settings to the wedge parser.
// Simulate a UID-only read at the native bridge, with no physical tag or proof.
async function installReader(page: Page) {
  await page.addInitScript(() => {
    const bridge: NativeBridge = {
      onmessage: null,
      postMessage(message) {
        if (JSON.parse(message).op !== 'hello') return;
        queueMicrotask(() =>
          bridge.onmessage?.({
            data: JSON.stringify({ version: 2, event: 'ready', features: ['scanAck'] }),
          }),
        );
      },
    };
    Object.assign(window, { PassBookNative: bridge });
  });
}

async function expectPhoneControls(screen: Page) {
  const bar = screen.getByTestId('scan-input-bar');
  for (const control of [
    bar.getByTestId('bar-camera'),
    bar.getByTestId('bar-type'),
    bar.getByTestId('scan-inside-open'),
    bar.getByTestId('scan-call-manager'),
    bar.getByRole('radio', { name: 'Check in' }),
    bar.getByRole('radio', { name: 'Look up' }),
  ]) {
    await expect(control).toBeInViewport({ ratio: 1 });
  }
  await expect
    .poll(async () => {
      const sheet = await screen.getByTestId('scan-sheet').boundingBox();
      const dock = await bar.boundingBox();
      return sheet && dock ? Math.abs(sheet.y + sheet.height - dock.y) : Number.POSITIVE_INFINITY;
    })
    .toBeLessThanOrEqual(1);
}

test('Test desk reviews a simulated user-bound Basic tag and admits the whole party', async ({
  browser,
  page,
}) => {
  const { org } = readSeed();
  const admin = await recentAdminApi();
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  const guestContext = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const template = await cloneEdited(
      admin,
      org.id,
      GENERIC_BLUEPRINT,
      uid('Tag membership'),
      (manifest) => {
        for (const binding of manifest.bindings) {
          if (binding.to?.barcode === '*' && binding.to.prop === 'altText')
            binding.value = 'Member code';
        }
        if ('lookup' in manifest.scan) delete manifest.scan.lookup;
        manifest.scan = {
          ...manifest.scan,
          actions: [{ id: 'enter', kind: 'check_in', label: 'Check in' }],
        };
      },
      'test',
    );
    const member = await participant(page, admin, org.id, template);
    const guest = await participant(await guestContext.newPage(), admin, org.id, template);
    const now = Date.now();
    const event = await admin.send(
      'POST',
      '/api/v1/scan-events',
      {
        orgId: org.id,
        name: uid('Tag party'),
        templateIds: [template.id],
        timeZone: 'UTC',
        opensAt: now - 60_000,
        closesAt: now + 3_600_000,
        reentry: false,
        capacity: 3,
        hardLimit: true,
        unitAdmission: { arrivals: 3 },
      },
      TEST,
    );
    const path = `/api/v1/scan-events/${event.id}`;
    const allowances = `${path}/guest-allowances`;
    const { eventRevision } = await admin.send<GuestAllowancePage>(
      'GET',
      allowances,
      undefined,
      TEST,
    );
    await admin.send(
      'POST',
      allowances,
      {
        passId: member.passId,
        ownerGeneration: member.ownerGeneration,
        eventRevision,
        included: 1,
      },
      TEST,
    );
    await admin.send(
      'POST',
      `${path}/guest-tickets`,
      { passId: guest.passId, ownerGeneration: guest.ownerGeneration, eventRevision },
      TEST,
    );
    const { staff, pin } = await admin.send(
      'POST',
      '/api/v1/scan-staff',
      { orgId: org.id, name: uid('Tag desk'), role: 'desk', identify: true },
      TEST,
    );
    const session = await admin.send(
      'POST',
      '/api/v1/scanning-sessions',
      {
        orgId: org.id,
        name: uid('Tag session'),
        timeZone: 'UTC',
        accepts: { eventId: event.id },
        settings: {
          staffSignIn: true,
          flow: 'choose',
          reader: 'nfc',
          tags: { assignAll: 'desk', confirmBasic: 'staff' },
        },
      },
      TEST,
    );
    const device = await admin.send(
      'POST',
      `/api/v1/scanning-sessions/${session.id}/devices`,
      { name: uid('Phone'), surface: 'phone' },
      TEST,
    );
    const screen = await context.newPage();
    const pageErrors: string[] = [];
    screen.on('pageerror', (error) => pageErrors.push(error.name));
    await installReader(screen);
    await pairScanner(screen, device.pairing.code);
    await signInAs(screen, { name: staff.name, pin });
    await screen.getByTestId('scan-start').click();
    const tag = { uid: `04${randomBytes(6).toString('hex')}`, tech: 'a', source: 'native' };
    const bound = await deviceCall(screen, 'POST', '/tags/bind', {
      idempotencyKey: uuidv7(),
      binding: 'user',
      card: { method: 'camera', code: await testBarcode(admin, member.passId) },
      tag,
    });
    expect(bound.status).toBe(200);
    expect(bound.body).toMatchObject({ status: 'bound', scope: 'user', assurance: 'basic' });
    const { approvalId, idempotencyKey } = await selectParty(member, guest);
    await screen.bringToFront();
    const resolved = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/resolve'));
    await screen.evaluate((tag) => {
      const bridge = (window as unknown as { PassBookNative: NativeBridge }).PassBookNative;
      bridge.onmessage?.({
        data: JSON.stringify({ version: 2, event: 'scan', id: 'test-tag', source: 'nfc-tag', tag }),
      });
    }, tag);
    expect(await (await resolved).json()).toMatchObject({
      kind: 'heads_up',
      reason: 'check_required',
      partyReady: true,
      tag: { scope: 'user', assurance: 'basic' },
      card: { mode: 'test', passId: member.passId },
    });
    const review = screen.getByRole('button', { name: /Review party.*Check Basic tag/ });
    await expect(review).toBeVisible();
    await expectPhoneControls(screen);
    await screen.setViewportSize({ width: 320, height: 640 });
    await expectPhoneControls(screen);
    await review.click();
    const admit = screen.getByRole('button', { name: 'Admit 3 1 included · 1 ticket' });
    await expect(admit).toBeVisible();
    await screen.setViewportSize({ width: 844, height: 390 });
    await expect(screen.locator('.scan-shell[data-wide]')).toBeVisible();
    await expect(admit).toBeVisible();
    await screen.setViewportSize({ width: 390, height: 844 });
    await expect(screen.getByTestId('scan-sheet')).toBeVisible();
    await expectPhoneControls(screen);
    await expect(admit).toBeVisible();
    expect((await admin.send('GET', path, undefined, TEST)).arrived).toBe(0);
    const submitted = screen.waitForResponse((r) => r.url().endsWith('/api/v1/scan/parties'));
    await admit.click();
    const response = await submitted;
    expect(response.status()).toBe(200);
    expect(response.request().postDataJSON()).toMatchObject({
      approvalId,
      idempotencyKey,
      input: { method: 'nfc', tag },
    });
    expect(await response.json()).toMatchObject({
      admitted: 3,
      replay: false,
      counts: { event: { arrived: 3, inside: 3 } },
    });
    await expect(screen.getByText('Admitted 3', { exact: true })).toBeVisible();
    await expect(screen.getByTestId('scan-count')).toHaveText('3/3');
    await expectPhoneControls(screen);
    expect((await admin.send('GET', path, undefined, TEST)).arrived).toBe(3);
    const remaining = await admin.send<GuestAllowancePage>('GET', allowances, undefined, TEST);
    expect(
      remaining.items.find((item) => item.passId === member.passId)?.allowance?.remaining,
    ).toBe(0);
    expect(pageErrors).toEqual([]);
  } finally {
    await context.close();
    await guestContext.close();
    await admin.dispose();
  }
});
