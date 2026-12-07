import { expect, test } from '@playwright/test';
import { recentAdminApi, recentAdminState, uid } from '../helpers/api.ts';
import { entries, pairedKiosk } from '../helpers/kiosk.ts';
import { readSeed } from '../helpers/seed.ts';

// SK20_SHOTS=<dir> also writes the panel at three widths in both themes.
const SHOTS = process.env.SK20_SHOTS;
const WIDTHS = [
  { name: '390', width: 390, height: 844 },
  { name: '834', width: 834, height: 1112 },
  { name: '1440', width: 1440, height: 900 },
];

test('the lesson opens on the Lobby page and the Lobby pauses while it runs', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  // A lesson runs in Test mode, so the Lobby it opens on is a Test Lobby.
  const asTest = { 'x-passbook-mode': 'test' };
  const session = await api.send(
    'POST',
    '/api/v1/scanning-sessions',
    {
      orgId,
      name: uid('Lobby session'),
      timeZone: 'UTC',
      settings: { staffSignIn: true },
    },
    asTest,
  );
  const device = await api.send(
    'POST',
    `/api/v1/scanning-sessions/${session.id}/devices`,
    {
      deviceRole: 'kiosk',
      name: uid('Lobby'),
      kiosk: {
        entries: entries(),
        findMeKinds: ['email'],
        direction: 'in',
        hours: null,
        staffedHours: null,
        idle: { warnS: 20, resetS: 60 },
        help: { unstaffedText: 'Please see the front desk.' },
        walkIn: null,
        kioskExitRole: 'desk',
        kioskOverrideRole: 'door',
        network: { cidrs: [] },
        signatureRetentionDays: null,
        presetId: null,
      },
    },
    asTest,
  );
  const lobby = { session, device, code: device.pairing.code as string };
  const { context } = await pairedKiosk(browser, lobby.code);
  const admin = await browser.newContext({
    storageState: await recentAdminState(),
    reducedMotion: 'reduce',
  });
  try {
    const page = await admin.newPage();
    await page.goto(
      `/admin/o/${orgId}/scanning/sessions/${lobby.session.id}/devices/${lobby.device.id}?mode=test`,
    );
    await expect(page.getByRole('main').getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.getByRole('button', { name: 'Rehearse' }).click();
    const panel = page.locator('[data-lesson-panel]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('Opening the Lobby');

    if (SHOTS) {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        for (const v of WIDTHS) {
          await page.setViewportSize({ width: v.width, height: v.height });
          await page.screenshot({ path: `${SHOTS}/lobby-${v.name}-${scheme}.png` });
        }
      }
    }

    await page
      .getByRole('main')
      .getByRole('button', { name: 'Pause', exact: true })
      .click({ timeout: 15_000 });
    await page
      .getByRole('alertdialog')
      .locator('button:not([data-lesson-focus])', { hasText: 'Pause' })
      .click({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  } finally {
    await admin.close();
    await context.close();
    await api.dispose();
  }
});
