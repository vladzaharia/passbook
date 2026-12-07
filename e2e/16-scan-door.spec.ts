import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { CONSOLE_MIN_WIDTH } from '../src/shared/scan-surfaces.ts';
import { paneWidthFor } from '../src/web/scan/result/pane.ts';
import { createPass, recentAdminApi, uid } from './helpers/api.ts';
import { cloneMemberBarcode } from './helpers/member-barcode.ts';
import { pairScanner } from './helpers/pair.ts';
import { publishTemplateVersion } from './helpers/releases.ts';
import { readSeed } from './helpers/seed.ts';

test('pair, Android barcode check-in, duplicate protection and undo', async ({ browser }) => {
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  const memberId = uid('SCAN').toUpperCase();
  const template = await cloneMemberBarcode(api, orgId, uid('Door template'));
  const release = await publishTemplateVersion(
    api,
    orgId,
    template.id,
    template.versions[0].version,
  );
  const pass = await createPass(api, orgId, {
    memberId,
    holder: 'Scanner Guest',
    templateId: template.id,
    release,
  });
  const created = await api.send('POST', '/api/v1/scanners', {
    orgId,
    name: uid('Android door'),
    kind: 'device',
    accepts: { templateIds: [template.id] },
    timeZone: 'UTC',
    settings: { reader: 'barcode', lookup: true },
  });
  const lookupPass = await createPass(api, orgId, {
    memberId: uid('LOOKUP').toUpperCase(),
    holder: 'Lookup Guest',
    templateId: template.id,
    release,
  });
  const context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const native = {
      sent: [] as Record<string, unknown>[],
      onmessage: null as ((e: { data: string }) => void) | null,
      postMessage(message: string) {
        this.sent.push(JSON.parse(message));
      },
    };
    Object.assign(window, { PassBookNative: native });
  });
  try {
    await pairScanner(page, created.pairing.code);
    expect(new URL(page.url()).hash).toBe('');
    await page.getByTestId('scan-start').click();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Keep results until tapped' }).click();
    await page.keyboard.press('Escape');
    const nativeRead = (id: string, value = memberId) =>
      page.evaluate(
        ({ id, value }) => {
          const bridge = (
            window as unknown as { PassBookNative: { onmessage: (e: { data: string }) => void } }
          ).PassBookNative;
          bridge.onmessage({
            data: JSON.stringify({ version: 1, event: 'scan', source: 'barcode', id, value }),
          });
        },
        { id, value },
      );
    await nativeRead('first');
    await expect(page.getByTestId('scan-result')).toContainText('Checked in');
    await expect(page.getByTestId('scan-result')).toContainText('Scanner Guest');
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { PassBookNative: { sent: Record<string, unknown>[] } }
            ).PassBookNative.sent
              .filter((m) => m.op === 'result' && m.id === 'first')
              .at(-1)?.outcome,
        ),
      )
      .toBe('accepted');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as { PassBookNative: { sent: { op: string }[] } }
          ).PassBookNative.sent.at(-1)?.op,
      ),
    ).toBe('start');
    await nativeRead('duplicate');
    const scans = await api.get(`/api/v1/scans?orgId=${orgId}`);
    expect(
      scans.items.filter(
        (s: { passId: string; outcome: string }) => s.passId === pass.id && s.outcome === 'ok',
      ),
    ).toHaveLength(1);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByTestId('scan-count')).toContainText('Today 0');
    await page.screenshot({
      path: test.info().outputPath('scanner-m1-android.png'),
      fullPage: true,
    });
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Search or type a code', exact: true }).click();
    await page.getByRole('textbox', { name: 'Name, email or code' }).fill('Lookup');
    await page.getByRole('button', { name: /^Lookup Guest/ }).click();
    await expect(page.getByRole('heading', { name: 'Lookup Guest' })).toBeFocused();
    // Picking a person resolves a card; the explicit primary is what checks them in.
    const before = await api.get(`/api/v1/scans?orgId=${orgId}&passId=${lookupPass.id}`);
    expect(before.items).toHaveLength(0);
    await expect(page.locator('.scan-pass-preview .pc-card')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath('scanner-lookup-confirm-phone.png') });
    await page.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(page.getByTestId('scan-result')).toContainText('Lookup Guest');
    await expect(page.getByTestId('scan-result')).toContainText('Checked in');
    await expect(page.getByTestId('scan-result')).toHaveAttribute('data-phase', 'up');
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const width of [320, 390, 820, 1180]) {
        await page.setViewportSize({ width, height: width === 1180 ? 820 : 844 });
        // Crossing the console floor swaps the sheet for the pane in a later render; measure only once the shell has switched and the card is back.
        const shell = page.getByRole('main', { name: 'Scanner' });
        if (width < CONSOLE_MIN_WIDTH) await expect(shell).not.toHaveAttribute('data-wide');
        else await expect(shell).toHaveAttribute('data-wide', '');
        await expect(page.getByTestId('scan-result')).toBeVisible();
        const box = await page.getByTestId('scan-result').boundingBox();
        const dock = await page.getByTestId('scan-input-bar').boundingBox();
        if (width < CONSOLE_MIN_WIDTH) {
          // Camera-first: the verdict is a bottom sheet joined to the input bar; the buddy steps aside.
          const top = 117;
          // The actions sit under the result in the same sheet, so the sheet is what meets the bar.
          const sheet = await page.getByTestId('scan-sheet').boundingBox();
          const bottom = Math.round((sheet?.y ?? 0) + (sheet?.height ?? 0));
          expect(sheet?.y).toBeGreaterThanOrEqual(top);
          expect(Math.abs(bottom - Math.round(dock?.y ?? 0))).toBeLessThanOrEqual(1);
          await expect(page.locator('.scan-buddy-seat')).toHaveCSS('opacity', '0');
        } else {
          // From the console floor the verdict is a column at the right edge (#1272 CF4c); the camera panel keeps the buddy.
          expect(box?.x).toBeGreaterThanOrEqual(width - (paneWidthFor(width) ?? 0) - 1);
          expect(box?.y).toBeGreaterThanOrEqual(0);
        }
        const accessibility = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(accessibility.violations).toEqual([]);
        await page.screenshot({
          path: test.info().outputPath(`scanner-door-${width}-${colorScheme}.png`),
        });
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByRole('button', { name: /^View pass$|\. Details$/ }).click();
    await expect(page.getByRole('dialog', { name: 'Pass', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Show pass', exact: true }).click();
    await expect(page.locator('.pc-barcode')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    // The sheet's actions hold the line until the verdict is dismissed.
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: /Last scan:/ }).click();
    await page.getByRole('radio', { name: 'Recent scans' }).click();
    await expect(page.getByRole('dialog')).toContainText('Lookup Guest');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('menuitem', { name: 'This shift', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Scans');
    await expect(page.getByRole('dialog')).toContainText('Done');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await page.getByRole('button', { name: /Last scan:/ }).click();
    await expect(page.getByRole('radio', { name: 'Recent scans' })).toBeVisible();
    await nativeRead('unknown', uid('UNKNOWN'));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('scan-verdict')).toHaveAttribute('data-kind', 'refused');
    await expect(page.getByRole('heading', { name: 'Not found', exact: true })).toBeVisible();
    await expect(page.getByTestId('scan-result')).toHaveAttribute('data-phase', 'up');
    await page.screenshot({ path: test.info().outputPath('scanner-refused-phone.png') });
    // Camera-first: a swipe down on the sheet's grabber retracts the verdict (no tap on the tint).
    const grab = await page.locator('.scan-result-grab').boundingBox();
    expect(grab).not.toBeNull();
    if (grab) {
      const x = grab.x + grab.width / 2;
      await page.mouse.move(x, grab.y + 10);
      await page.mouse.down();
      await page.mouse.move(x, grab.y + 140, { steps: 6 });
      await page.mouse.up();
    }
    await expect(page.getByTestId('scan-result')).toHaveCount(0);
  } finally {
    await context.close();
    await api.dispose();
  }
});

test('camera decodes a real QR frame through the wasm worker', async ({ browser }) => {
  const { default: bwipjs } = await import('bwip-js/node');
  const api = await recentAdminApi();
  const orgId = readSeed().org.id;
  const memberId = uid('CAMERA').toUpperCase();
  const template = await cloneMemberBarcode(api, orgId, uid('Camera ticket'));
  const release = await publishTemplateVersion(
    api,
    orgId,
    template.id,
    template.versions[0].version,
  );
  await createPass(api, orgId, {
    memberId,
    holder: 'Camera Guest',
    templateId: template.id,
    release,
  });
  const created = await api.send('POST', '/api/v1/scanners', {
    orgId,
    name: uid('Camera door'),
    kind: 'device',
    accepts: { templateIds: [template.id] },
    timeZone: 'UTC',
  });
  const png = await bwipjs.toBuffer({ bcid: 'qrcode', text: memberId, scale: 6, padding: 6 });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(
    async ({ image }) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 960;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('No test canvas');
        const qr = new Image();
        qr.src = image;
        await qr.decode();
        const draw = () => {
          ctx.fillStyle = 'white';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(qr, 240, 120, 480, 480);
        };
        draw();
        setInterval(draw, 100);
        return canvas.captureStream(10);
      };
    },
    { image: `data:image/png;base64,${png.toString('base64')}` },
  );
  try {
    await pairScanner(page, created.pairing.code);
    await page.getByTestId('scan-start').click();
    await expect(page.getByTestId('scan-result')).toContainText('Camera Guest', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('scan-result')).toContainText('Checked in');
    await expect(page.getByTestId('scan-result')).toHaveAttribute('data-phase', 'up');
    await page.screenshot({ path: test.info().outputPath('scanner-m1-camera-phone.png') });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await api.dispose();
  }
});
