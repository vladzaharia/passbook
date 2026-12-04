import { expect, test } from '@playwright/test';
import { recentAdminApi, uid } from './helpers/api.ts';
import {
  card,
  consoleSwitch,
  type DeviceType,
  deviceRow,
  planSession,
  sessionUrl,
  storeKioskSettings,
} from './helpers/device-type.ts';
import { pairScanner } from './helpers/pair.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });

const MARKER: Record<DeviceType, string> = {
  scanner: 'scan-start',
  operator: 'operator-workspace',
  customer: 'duo-customer-display',
  kiosk: 'kiosk-root',
};

test('one paired device moves through every type from the Console without re-pairing', async ({
  browser,
  page,
}) => {
  const api = await recentAdminApi();
  const device = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  try {
    const { orgId, sessionId, devices } = await planSession(api, 'standard');
    const name = uid('Door');
    const added = await api.send('POST', devices, { name, surface: 'phone' });
    await storeKioskSettings(api, sessionId, added.id);

    const screen = await device.newPage();
    await pairScanner(screen, added.pairing.code);
    await expect(screen.getByTestId(MARKER.scanner)).toBeVisible();

    await page.goto(sessionUrl(orgId, sessionId));
    for (const type of ['operator', 'customer', 'kiosk', 'scanner'] as const) {
      await consoleSwitch(page, name, type);
      await expect(screen.getByTestId(MARKER[type]), `the device shows ${type}`).toBeVisible({
        timeout: 60_000,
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
