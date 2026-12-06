import { type Browser, expect, type Page, test } from '@playwright/test';
import { createPass, recentAdminApi, uid } from './helpers/api.ts';
import { cloneMemberBarcode } from './helpers/member-barcode.ts';
import { pairScanner } from './helpers/pair.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

async function paired(
  browser: Browser,
  code: string,
  reader = false,
  extraHTTPHeaders?: Record<string, string>,
) {
  const context = await browser.newContext({
    viewport: reader ? { width: 390, height: 844 } : { width: 800, height: 900 },
    reducedMotion: 'reduce',
    ...(extraHTTPHeaders ? { extraHTTPHeaders } : {}),
  });
  const page = await context.newPage();
  if (reader)
    await page.addInitScript(() => {
      Object.assign(window, { PassBookNative: { onmessage: null, postMessage() {} } });
    });
  await pairScanner(page, code);
  return { context, page };
}

const read = (page: Page, value: string) =>
  page.evaluate((code) => {
    (
      window as unknown as { PassBookNative: { onmessage: (e: { data: string }) => void } }
    ).PassBookNative.onmessage({
      data: JSON.stringify({
        version: 1,
        event: 'scan',
        source: 'barcode',
        id: crypto.randomUUID(),
        value: code,
      }),
    });
  }, value);

test('public Screens never name a holder or a reason, a staff Monitor does', async ({
  browser,
}) => {
  const api = await recentAdminApi();
  const contexts: { close: () => Promise<void> }[] = [];
  try {
    const orgId = readSeed().org.id;
    const template = await cloneMemberBarcode(api, orgId, uid('Audience ticket'));
    const release = await publishTemplateVersion(
      api,
      orgId,
      template.id,
      template.versions[0].version,
    );
    const memberId = uid('AUDIENCE').toUpperCase();
    const holder = uid('Audience Guest');
    const pass = await createPass(api, orgId, {
      templateId: template.id,
      memberId,
      holder,
      release,
    });
    // A pass that was never let in: its exit scan is held (not inside).
    const heldId = uid('HELD').toUpperCase();
    const heldPass = await createPass(api, orgId, {
      templateId: template.id,
      memberId: heldId,
      holder: uid('Audience Held'),
      release,
    });
    for (const id of [pass.id, heldPass.id])
      await api.send('PUT', `/api/v1/passes/${id}/check-in`, { rules: { mode: 'in_out' } });
    const setup = (body: Record<string, unknown>) =>
      api.send('POST', '/api/v1/scan-setups', { orgId, timeZone: 'UTC', ...body });
    const door = await setup({
      name: uid('Audience door'),
      accepts: { templateIds: [template.id] },
      settings: { reader: 'barcode', direction: 'in' },
    });
    const exit = await setup({
      name: uid('Audience exit'),
      accepts: { templateIds: [template.id] },
      settings: { reader: 'barcode', direction: 'out' },
    });
    const watch = { scannerIds: [door.id, exit.id], allOrg: false };
    const customer = await setup({ name: uid('Audience screen'), deviceRole: 'customer', watch });
    const publicWall = await setup({
      name: uid('Public wall'),
      deviceRole: 'monitor',
      settings: { monitorAudience: 'public' },
      watch,
    });
    const staffWall = await setup({
      name: uid('Staff wall'),
      deviceRole: 'monitor',
      settings: { monitorAudience: 'staff' },
      watch,
    });
    const screen = await paired(browser, customer.pairing.code);
    const pub = await paired(browser, publicWall.pairing.code);
    const staff = await paired(browser, staffWall.pairing.code);
    const scanner = await paired(browser, door.pairing.code, true);
    const leaver = await paired(browser, exit.pairing.code, true);
    contexts.push(screen.context, pub.context, staff.context, scanner.context, leaver.context);

    await expect(screen.page.getByTestId('duo-customer-display')).toHaveAttribute(
      'data-status',
      'ready',
    );
    for (const wall of [pub.page, staff.page])
      await expect(wall.getByTestId('scan-live')).toHaveAttribute('data-view', 'monitor');
    // A dark system scheme: a Screen still comes up light, because its role says so.
    for (const { page } of [screen, pub, staff]) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    }
    await expect(screen.page.getByTestId('duo-customer-display')).toBeVisible();
    for (const wall of [pub.page, staff.page])
      await expect(wall.getByTestId('scan-live')).toHaveAttribute('data-view', 'monitor');

    await scanner.page.getByTestId('scan-start').click();
    await scanner.page.getByRole('button', { name: 'Menu', exact: true }).click();
    await scanner.page.getByRole('menuitemcheckbox', { name: 'Keep results until tapped' }).click();
    await scanner.page.keyboard.press('Escape');
    // The camera-first result sheet (CF1) has no tint tap: Done in the bar dismisses the verdict.
    const dismiss = async () => {
      await scanner.page.getByRole('button', { name: 'Done', exact: true }).click();
      await expect(verdict).toHaveCount(0);
    };
    const verdict = scanner.page.getByTestId('scan-result');
    const screenCard = screen.page.getByTestId('duo-customer-display');

    // ok: the Screen welcomes, the staff wall names the holder, the public wall does not.
    await read(scanner.page, memberId);
    await expect(verdict).toHaveAttribute('data-kind', 'ok');
    await expect(
      screen.page.getByRole('heading', { name: 'Checked in', exact: true }),
    ).toBeVisible();
    // Unattended and with no network lock (a scan setup has none), the staff wall names the holder
    // by initials and shows no photo (display-model §11.9).
    await expect(staff.page.getByTestId('scan-live')).toContainText('A. G.');
    await expect(staff.page.getByTestId('scan-live')).not.toContainText(holder);
    await expect(staff.page.getByRole('img', { name: holder, exact: true })).toHaveCount(0);
    await dismiss();

    // held: a pass that never came in is read at the exit.
    await leaver.page.getByTestId('scan-start').click();
    await read(leaver.page, heldId);
    await expect(leaver.page.getByTestId('scan-result')).toHaveAttribute('data-kind', 'heads_up');
    await expect(screenCard).toHaveAttribute('data-status', /^(attention|rejected)$/);
    await expect(screenCard).toHaveAttribute('data-signal', 'slate');
    await expect(screenCard.locator('.cstage-eyebrow')).toHaveCount(0);
    await expect(screenCard).not.toContainText(holder);

    // refused: a code no pass has.
    await read(scanner.page, uid('UNKNOWN'));
    await expect(verdict).toHaveAttribute('data-kind', 'refused');
    await expect(screenCard).toHaveAttribute('data-signal', 'slate');
    await expect(screenCard.locator('.cstage-eyebrow')).toHaveCount(0);
    await expect(screenCard).not.toContainText(holder);
    await expect(screenCard).not.toContainText('Not found');

    // The public wall has only arrivals and counts; the staff wall shows every row.
    await expect(staff.page.locator('[data-kind="heads_up"]').first()).toBeVisible();
    await expect(staff.page.locator('[data-kind="refused"]').first()).toBeVisible();
    const wall = pub.page.getByTestId('scan-live');
    await expect(wall).toBeVisible();
    await expect(pub.page.locator('[data-kind="heads_up"], [data-kind="refused"]')).toHaveCount(0);
    for (const text of [holder, 'Not found', 'Already']) await expect(wall).not.toContainText(text);
    await expect(pub.page.getByRole('img', { name: holder, exact: true })).toHaveCount(0);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await api.dispose();
  }
});

/** A square PNG as base64, drawn in a blank page: the holder's photo. */
const photoPng = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 270;
    canvas.height = 270;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('Canvas unavailable');
    c.fillStyle = '#eadac9';
    c.fillRect(0, 0, 270, 270);
    c.fillStyle = '#282c39';
    c.beginPath();
    c.arc(135, 100, 55, 0, Math.PI * 2);
    c.fill();
    c.fillRect(60, 170, 150, 100);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });

const INSIDE = '203.0.113.7';
const OUTSIDE = '198.51.100.9';

test('a staff Monitor locked to one address shows the name and photo from inside it and "Not allowed on this network" from outside it', async ({
  browser,
}) => {
  const api = await recentAdminApi();
  const contexts: { close: () => Promise<void> }[] = [];
  try {
    const orgId = readSeed().org.id;
    const template = await cloneMemberBarcode(api, orgId, uid('Northwind Climbing ticket'));
    const release = await publishTemplateVersion(
      api,
      orgId,
      template.id,
      template.versions[0].version,
    );
    const memberId = uid('LOCKED').toUpperCase();
    const holder = uid('Northwind Climbing Guest');
    const pass = await createPass(api, orgId, {
      templateId: template.id,
      memberId,
      holder,
      release,
    });
    const blank = await browser.newPage();
    contexts.push(blank);
    await api.send('PUT', `/api/v1/passes/${pass.id}/member-photo`, { png: await photoPng(blank) });
    const session = await api.send('POST', '/api/v1/scanning-sessions', {
      orgId,
      name: uid('Northwind Climbing door'),
      timeZone: 'UTC',
      accepts: { templateIds: [template.id] },
      settings: { reader: 'barcode', direction: 'in' },
    });
    const devices = `/api/v1/scanning-sessions/${session.id}/devices`;
    const door = await api.send('POST', devices, {
      name: uid('Northwind door'),
      surface: 'phone',
      overrides: {},
    });
    const monitor = await api.send('POST', devices, {
      name: uid('Northwind monitor'),
      deviceRole: 'monitor',
      overrides: { monitorAudience: 'staff' },
    });
    // The lock holds one address; set before pairing, so the monitor never attaches unlocked.
    await api.send('PUT', `${devices}/${monitor.id}/network`, { cidrs: [`${INSIDE}/32`] });
    const wall = await paired(browser, monitor.pairing.code, false, {
      'cf-connecting-ip': INSIDE,
    });
    const scanner = await paired(browser, door.pairing.code, true);
    contexts.push(wall.context, scanner.context);
    await expect(wall.page.getByTestId('scan-live')).toHaveAttribute('data-view', 'monitor');

    await scanner.page.getByTestId('scan-start').click();
    await read(scanner.page, memberId);
    await expect(scanner.page.getByTestId('scan-result')).toHaveAttribute('data-kind', 'ok');

    // Inside the lock: the full name and the photo.
    await expect(wall.page.getByTestId('scan-live')).toContainText(holder);
    await expect(wall.page.getByRole('img', { name: holder, exact: true })).toBeVisible();

    // The same paired screen from another address: the lock refuses it, so no row and no name.
    await wall.context.setExtraHTTPHeaders({ 'cf-connecting-ip': OUTSIDE });
    await wall.page.reload();
    await expect(wall.page.getByText('Not allowed on this network', { exact: true })).toBeVisible();
    await expect(wall.page.getByTestId('scan-live')).toHaveCount(0);
    await expect(wall.page.locator('body')).not.toContainText(holder);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
    await api.dispose();
  }
});
