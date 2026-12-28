import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Page } from '@playwright/test';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { decodePng } from '../../tools/lib/png.ts';

const labels = {
  desk: 'Open sharing review',
  visit: 'Confirm this visit',
  receipt: 'Open your account for a visit receipt',
};

// Decode the actual render in memory. A visible img can still have its bottom rows clipped.
export async function readSharingQr(page: Page, step: keyof typeof labels, locator: string) {
  const tile = page.locator('.sharing-qr .wl-sign-qr');
  const qr = tile.getByRole('img', { name: labels[step], exact: true }).and(page.locator('img'));
  await expect(qr).toBeVisible();
  await qr.evaluate((image: HTMLImageElement) => image.decode());
  const quiet = await tile.evaluate((box) => {
    const style = getComputedStyle(box);
    return {
      ground: style.backgroundColor,
      space: parseFloat(style.paddingLeft),
      width: box.getBoundingClientRect().width,
    };
  });
  expect(quiet.ground).toBe('rgb(255, 255, 255)');
  expect(quiet.space).toBeGreaterThanOrEqual(Math.floor(quiet.width / 10));
  const image = decodePng(await tile.screenshot({ animations: 'disabled' }));
  expect(Math.abs(image.width - image.height)).toBeLessThanOrEqual(1);
  const wasm = createRequire(import.meta.url).resolve('zxing-wasm/reader/zxing_reader.wasm');
  await prepareZXingModule({
    overrides: { wasmBinary: readFileSync(wasm).buffer as ArrayBuffer },
    fireImmediately: true,
  });
  const hits = await readBarcodes(
    {
      data: new Uint8ClampedArray(image.data),
      width: image.width,
      height: image.height,
      colorSpace: 'srgb',
    },
    { formats: ['QRCode'], tryHarder: true },
  );
  const [hit] = hits;
  if (!hit || hits.length !== 1) throw new Error('Expected one readable sharing code.');
  // No locators in assertion output.
  expect(hit.text === new URL(`/account#${step}=${locator}`, page.url()).href).toBe(true);
  return hit.text;
}
