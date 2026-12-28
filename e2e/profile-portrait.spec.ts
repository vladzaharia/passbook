import { expect, type Page, test } from '@playwright/test';
import { uid } from './helpers/api.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const imagePath = '/api/v1/me/profile/photos/';

// Use different aspect ratios so that a stale preview cannot satisfy the next assertion.
async function sample(page: Page, format: 'png' | 'jpeg') {
  const mimeType = `image/${format}`;
  const data = await page.evaluate((type) => {
    const canvas = document.createElement('canvas');
    canvas.width = type === 'image/png' ? 1024 : 600;
    canvas.height = type === 'image/png' ? 512 : 800;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable.');
    context.fillStyle = type === 'image/png' ? '#171d27' : '#27cebf';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(type).split(',')[1];
  }, mimeType);
  if (!data) throw new Error('No sample pixels.');
  return { name: `sample.${format}`, mimeType, buffer: Buffer.from(data, 'base64') };
}

async function save(page: Page, format: 'png' | 'jpeg') {
  const dialog = page.getByRole('dialog', { name: 'Portrait', exact: true });
  await expect(button(page, format === 'png' ? 'Add photo' : 'Replace photo')).toBeVisible();
  await dialog.locator('input[type="file"]').setInputFiles(await sample(page, format));
  const upload = page.waitForResponse(
    (r) => r.request().method() === 'PUT' && new URL(r.url()).pathname.startsWith(imagePath),
  );
  await button(page, 'Save photo').click();
  expect((await upload).status()).toBe(200);
  await expect(dialog).toHaveCount(0);
}

async function view(page: Page, trigger: string, width: number, height: number) {
  const read = page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.startsWith(imagePath),
  );
  if (trigger === 'View') await button(page, 'View').last().click();
  else await button(page, trigger).click();
  const response = await read;
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/png');
  expect(response.headers()['cache-control']).toContain('no-store');
  const photo = page.getByRole('img', { name: 'Your portrait' });
  await expect(photo).toBeVisible();
  await expect
    .poll(() => photo.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
    .toEqual([width, height]);
}

test('Account resizes a PNG and a JPEG, keeps private versions and removes the current portrait', async ({
  page,
}) => {
  const sub = uid('portrait-owner');
  await polaris('account', {
    sub,
    name: 'Test owner',
    email: `${sub}@example.test`,
    groups: ['passbook_console'],
  });
  await signInLinkAs(page, sub);
  await page.goto('/auth/oidc/start?next=%2Faccount');
  await page.waitForURL((url) => url.pathname === '/account');
  await button(page, 'Show personal details').click();
  await button(page, 'Show portrait').click();
  await save(page, 'png');
  await view(page, 'Show portrait', 512, 256);
  await save(page, 'jpeg');
  await view(page, 'Show portrait', 384, 512);
  const dialog = page.getByRole('dialog', { name: 'Portrait', exact: true });
  await expect(dialog.getByText('Previous', { exact: true })).toBeVisible();
  await expect(button(page, 'View')).toHaveCount(2);
  await view(page, 'View', 512, 256);
  await button(page, 'Remove photo').click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove photo', exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await button(page, 'Show portrait').click();
  await expect(dialog.getByText('Removed', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Your portrait' })).toHaveCount(0);
  await expect(button(page, 'Add photo')).toBeVisible();
});
