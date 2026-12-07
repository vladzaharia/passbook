import { expect, test } from '@playwright/test';
import { recentAdminApi, recentAdminState, uid } from './helpers/api.ts';
import { action, entries, issue, memberTemplate, pairedKiosk } from './helpers/kiosk.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

// SK20_SHOTS=<dir> also writes the panel at three widths in both themes.
const SHOTS = process.env.SK20_SHOTS;
const WIDTHS = [
  { name: '390', width: 390, height: 844 },
  { name: '834', width: 834, height: 1112 },
  { name: '1440', width: 1440, height: 900 },
];

test('the lesson ticks on the learner pressing pause and resume, then Discard leaves nothing', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  // A lesson runs in Test mode, so the Lobby it opens on is a Test Lobby.
  const asTest = { 'x-passbook-mode': 'test' };
  // Accepted here resolves each template's active version, which only a live release sets; the Test release issues.
  const live = await memberTemplate(api, orgId);
  const template = {
    id: live.id,
    release: await publishTemplateVersion(api, orgId, live.id, live.release.version, 'test'),
  };
  const session = await api.send(
    'POST',
    '/api/v1/scanning-sessions',
    {
      orgId,
      name: uid('Lobby session'),
      timeZone: 'UTC',
      accepts: { templateIds: [template.id] },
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
  const { context, page: lobbyPage } = await pairedKiosk(browser, lobby.code, { camera: true });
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

    const main = page.getByRole('main');
    const step = (title: string) => panel.getByRole('heading', { name: title });
    const practice = () =>
      api.send(
        'GET',
        `/api/v1/practice?orgId=${orgId}&lessonId=open-the-lobby`,
        undefined,
        asTest,
      ) as Promise<{ items: unknown[] }>;

    // Chapter 1: read the page. Next on the point step, then a press on Settings Edit.
    await expect(step('Now')).toBeVisible();
    await expect(main.locator('[data-tour="lobby-now"]')).toBeVisible();
    await expect(main.locator('[data-tour="lobby-settings-edit"]')).toBeVisible();
    await panel.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(step('Settings')).toBeVisible();
    await main.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(step('Pause')).toBeVisible({ timeout: 15_000 });

    // Chapter 2: the step ticks on the press and the screen that follows, never before.
    await expect(main.locator('[data-tour="lobby-pause"]')).toBeVisible();
    await main.getByRole('button', { name: 'Pause', exact: true }).click({ timeout: 15_000 });
    await page
      .getByRole('alertdialog')
      .locator('button:not([data-lesson-focus])', { hasText: 'Pause' })
      .click({ timeout: 15_000 });
    await expect(step('Resume')).toBeVisible({ timeout: 45_000 });
    await expect(main.locator('[data-tour="lobby-resume"]')).toBeVisible();
    await main.getByRole('button', { name: 'Resume', exact: true }).click({ timeout: 15_000 });
    await expect(panel).toContainText(/2 of \d+ chapters done|Chapter 3 of/, { timeout: 45_000 });

    // Chapter 3 on the real Lobby screen: it shows both modules, then a guest is served.
    await expect(step('Accepted here')).toBeVisible({ timeout: 30_000 });
    expect((await practice()).items.length).toBeGreaterThan(0);
    await expect(lobbyPage.getByTestId('kiosk-accepted')).toBeVisible();
    await expect(lobbyPage.getByTestId('kiosk-howto')).toBeVisible();
    await panel.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(step('How to scan')).toBeVisible();
    // The screen reaches the server with the Lobby's 30 s heartbeat, but a check-in shows for 4 s. The
    // Find me list stays up until the guest is idle, so a heartbeat reports it and the step ticks.
    const email = `${uid('guest')}@example.test`;
    await issue(
      api,
      orgId,
      template,
      { holder: 'Mira Okafor', memberId: uid('MEM'), email },
      email,
      'test',
    );
    await action(lobbyPage, 'findMe').click();
    await lobbyPage.getByLabel('Email').fill(email);
    await lobbyPage.getByTestId('kiosk-lookup-go').click();
    await expect(lobbyPage.getByTestId('kiosk-chooser')).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Lesson done' })).toBeVisible({
      timeout: 60_000,
    });
    await panel.getByRole('button', { name: 'Discard' }).click();
    await expect.poll(async () => (await practice()).items.length, { timeout: 30_000 }).toBe(0);
  } finally {
    await admin.close();
    await context.close();
    await api.dispose();
  }
});
