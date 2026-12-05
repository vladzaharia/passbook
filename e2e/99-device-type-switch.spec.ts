import { expect, type Page, test } from '@playwright/test';
import { createPass, recentAdminApi, uid } from './helpers/api.ts';
import {
  card,
  consoleSwitch,
  type DeviceType,
  deviceRow,
  openReview,
  openSession,
  planSession,
  sessionUrl,
  setPreset,
  storeKioskSettings,
  switchByApi,
  TYPE_NAME,
} from './helpers/device-type.ts';
import { cloneMemberBarcode } from './helpers/member-barcode.ts';
import { pairScanner } from './helpers/pair.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });

const MARKER: Record<DeviceType, string> = {
  scanner: 'scan-start',
  operator: 'operator-workspace',
  customer: 'duo-customer-display',
  kiosk: 'kiosk-attract',
};

test('one paired device moves through every type from the Console without re-pairing', async ({
  browser,
  page,
}) => {
  const api = await recentAdminApi();
  const device = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  try {
    const { orgId, sessionId, devices } = await planSession(api, 'standard');
    const name = uid('Door');
    const added = await api.send('POST', devices, { name, surface: 'phone' });
    await storeKioskSettings(api, sessionId, added.id);

    const screen = await device.newPage();
    await pairScanner(screen, added.pairing.code);
    await expect(screen.getByTestId(MARKER.scanner)).toBeVisible();

    await page.goto(sessionUrl(orgId, sessionId));
    // Customer -> Kiosk directly is the product bug below, so a Scanner step sits between them.
    for (const type of ['operator', 'customer', 'scanner', 'kiosk', 'scanner'] as const) {
      await consoleSwitch(page, name, type);
      await expect(screen.getByTestId(MARKER[type]), `the device shows ${type}`)
        .toBeVisible({ timeout: 60_000 })
        .catch(async (error) => {
          const row = await deviceRow(api, sessionId, added.id);
          throw new Error(
            `${error.message}\nserver: ${JSON.stringify([row.typeStatus, row.view])}`,
          );
        });
      await expect(screen.getByTestId('scan-pair'), 'no re-pair').toBeHidden();
      await expect
        .poll(async () => (await deviceRow(api, sessionId, added.id)).typeStatus?.state, {
          timeout: 60_000,
        })
        .toBe('applied');
      await page.reload();
      await expect(card(page, name).getByTestId('device-type-status')).toContainText('Applied');
    }
  } finally {
    await device.close();
    await api.dispose();
  }
});

// Product bug: a customer screen switched to Kiosk is stranded. Its session reads now fail with 403
// KIOSK_NOT_ALLOWED (guard.ts:203 runs kioskGate, guard-kiosk.ts:111, before assertTypeFence's 409
// DEVICE_TYPE_CHANGED), and the client only re-reads /device/type on that 409, on a session type change
// or on phase 'error' (use-type-watch.ts, scan-app.tsx:90). Remove test.fail when fixed.
test('a customer screen switched to Kiosk becomes the Kiosk', async ({ browser }) => {
  test.fail(
    true,
    'Customer to Kiosk strands the device: guard.ts:203 answers 403 before the 409 fence',
  );
  const api = await recentAdminApi();
  const device = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  try {
    const { sessionId, devices } = await planSession(api, 'standard');
    const added = await api.send('POST', devices, { name: uid('Screen'), surface: 'phone' });
    await storeKioskSettings(api, sessionId, added.id);
    await switchByApi(api, sessionId, added.id, 'customer');
    const screen = await device.newPage();
    await pairScanner(screen, added.pairing.code);
    await expect(screen.getByTestId(MARKER.customer)).toBeVisible({ timeout: 60_000 });
    await switchByApi(api, sessionId, added.id, 'kiosk');
    await expect(screen.getByTestId(MARKER.kiosk)).toBeVisible({ timeout: 40_000 });
  } finally {
    await device.close();
    await api.dispose();
  }
});

test('a bulk switch to Kiosk lets one device through and says why the other stays', async ({
  page,
}) => {
  const api = await recentAdminApi();
  try {
    const { orgId, sessionId, devices } = await planSession(api, 'standard');
    const ready = uid('Ready');
    const bare = uid('Bare');
    const a = await api.send('POST', devices, { name: ready, surface: 'phone' });
    const b = await api.send('POST', devices, { name: bare, surface: 'phone' });
    await storeKioskSettings(api, sessionId, a.id);

    await page.goto(sessionUrl(orgId, sessionId));
    const dialog = await openReview(page, [ready, bare], 'kiosk');
    await expect(dialog).toContainText('1 of 2 cannot become Kiosk');
    await expect(dialog).toContainText('Stays Scanner');
    await expect(dialog).toContainText('Needs kiosk settings first.');
    await expect(dialog).toContainText('Becomes Kiosk');
    await dialog.getByRole('button', { name: 'Change 1 device', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect((await deviceRow(api, sessionId, a.id)).view?.type).toBe('kiosk');
    expect((await deviceRow(api, sessionId, b.id)).view?.type).toBe('scanner');
  } finally {
    await api.dispose();
  }
});

test('a plan without the feature shows Included from and the API refuses the type', async ({
  page,
}) => {
  const api = await recentAdminApi();
  try {
    const { orgId, sessionId, devices } = await planSession(api, 'starter');
    const name = uid('Door');
    const added = await api.send('POST', devices, { name, surface: 'phone' });
    await page.goto(sessionUrl(orgId, sessionId));
    await page.getByRole('checkbox', { name: `Select ${name}`, exact: true }).check();
    await page.getByRole('button', { name: 'Change type', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Change type', exact: true });
    for (const type of ['operator', 'customer', 'kiosk'] as const) {
      await expect(
        dialog.getByRole('button', { name: new RegExp(`^${TYPE_NAME[type]}`) }),
      ).toContainText('Included from Season Pass');
    }
    await expect(switchByApi(api, sessionId, added.id, 'operator')).rejects.toThrow(
      /403.*FEATURE_NOT_INCLUDED/,
    );
    expect((await deviceRow(api, sessionId, added.id)).view?.type).toBe('scanner');
  } finally {
    await api.dispose();
  }
});

test('a plan lapse suspends Kiosk, Customer screen and Operator, and a restored plan clears it', async ({
  browser,
  page,
}) => {
  const api = await recentAdminApi();
  const device = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  });
  try {
    const { orgId, sessionId, devices } = await planSession(api, 'standard');
    const made = async (name: string) => api.send('POST', devices, { name, surface: 'phone' });
    const kiosk = await made(uid('Kiosk'));
    const customer = await made(uid('Screen'));
    const operator = await made(uid('Desk'));
    await storeKioskSettings(api, sessionId, kiosk.id);
    await switchByApi(api, sessionId, kiosk.id, 'kiosk');
    await switchByApi(api, sessionId, customer.id, 'customer');
    await switchByApi(api, sessionId, operator.id, 'operator');

    const screen = await device.newPage();
    await pairScanner(screen, kiosk.pairing.code);
    await expect(screen.getByTestId(MARKER.kiosk)).toBeVisible({ timeout: 60_000 });

    await setPreset(api, orgId, 'starter');
    for (const row of [kiosk, customer, operator]) {
      await expect
        .poll(async () => (await deviceRow(api, sessionId, row.id)).view?.suspended?.includedFrom)
        .toBeTruthy();
    }
    expect((await deviceRow(api, sessionId, kiosk.id)).view?.type, 'the type is kept').toBe(
      'kiosk',
    );
    await page.goto(sessionUrl(orgId, sessionId));
    await expect(page.getByTestId('session-device').first()).toBeVisible();
    await expect(page.getByText('Suspended · Included from Season Pass')).toHaveCount(3);
    await expect(screen.getByText('Please see the desk')).toBeVisible({ timeout: 60_000 });

    await setPreset(api, orgId, 'standard');
    await expect
      .poll(async () => (await deviceRow(api, sessionId, kiosk.id)).view?.suspended)
      .toBeUndefined();
    await expect(screen.getByTestId(MARKER.kiosk)).toBeVisible({ timeout: 60_000 });
  } finally {
    await device.close();
    await api.dispose();
  }
});

const nativeStub = (page: Page) =>
  page.addInitScript(() => {
    Object.assign(window, {
      PassBookNative: { sent: [], onmessage: null, postMessage() {} },
    });
  });

test('a device offline during the switch reconnects, applies it and has its queued read refused', async ({
  browser,
  page,
}) => {
  const api = await recentAdminApi();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  try {
    const orgId = readSeed().org.id;
    const template = await cloneMemberBarcode(api, orgId, uid('Offline template'));
    const release = await publishTemplateVersion(
      api,
      orgId,
      template.id,
      template.versions[0].version,
    );
    const memberId = uid('OFF').toUpperCase();
    await createPass(api, orgId, {
      memberId,
      holder: 'Olga Off',
      templateId: template.id,
      release,
    });
    const { sessionId, devices } = await openSession(api, orgId, {
      accepts: { templateIds: [template.id] },
      settings: { reader: 'barcode', lookup: true, offline: true, whenOffline: 'decide' },
    });
    const name = uid('Phone');
    const added = await api.send('POST', devices, { name, surface: 'phone' });

    const screen = await context.newPage();
    await nativeStub(screen);
    await pairScanner(screen, added.pairing.code);
    await screen.getByTestId('scan-start').click();
    await context.setOffline(true);
    await screen.waitForFunction(() => !navigator.onLine);
    await screen.evaluate((value) => {
      (
        window as unknown as { PassBookNative: { onmessage: (e: { data: string }) => void } }
      ).PassBookNative.onmessage({
        data: JSON.stringify({ version: 1, event: 'scan', source: 'barcode', id: 'off1', value }),
      });
    }, memberId);
    await screen.getByRole('button', { name: 'Let in', exact: true }).click();

    await switchByApi(api, sessionId, added.id, 'customer');
    await context.setOffline(false);
    await expect(screen.getByTestId(MARKER.customer)).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => (await deviceRow(api, sessionId, added.id)).typeStatus?.state, {
        timeout: 60_000,
      })
      .toBe('applied');
    expect((await deviceRow(api, sessionId, added.id)).typeStatus?.refusedOffline).toBe(1);
    await page.goto(sessionUrl(orgId, sessionId));
    await expect(card(page, name)).toContainText('1 offline scan refused');
  } finally {
    await context.close();
    await api.dispose();
  }
});
