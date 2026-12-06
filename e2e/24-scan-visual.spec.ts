import { expect, type Page, test } from '@playwright/test';
import { CONSOLE_MIN_WIDTH } from '../src/shared/scan-surfaces.ts';
import { paneWidthFor } from '../src/web/scan/result/pane.ts';
import { gotoVisual } from './helpers/visual.ts';

const passes = [
  'event',
  'boarding',
  'identity',
  'membership',
  'loyalty',
  'wallet',
  'coupon',
  'generic',
];
const viewports = [
  { width: 320, height: 640, scheme: 'light' as const },
  { width: 390, height: 844, scheme: 'light' as const },
  { width: 820, height: 1180, scheme: 'light' as const },
  { width: 1366, height: 900, scheme: 'dark' as const },
  { width: 1366, height: 480, scheme: 'dark' as const },
];
const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="150" viewBox="0 0 480 150"><rect width="480" height="150" rx="28" fill="#0f766e"/><circle cx="76" cy="75" r="38" fill="#d9f4ef"/><path d="M58 75h36M76 57v36" stroke="#0f766e" stroke-width="8" stroke-linecap="round"/><text x="136" y="91" fill="#fff" font-family="sans-serif" font-size="46" font-weight="700">Northwind</text></svg>`;

async function serveVisualLogo(page: Page) {
  await page.route('**/api/v1/scan/branding/logo*', (route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: logo }),
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function expectWithinViewport(page: Page, selector: string) {
  const box = await page.locator(selector).boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(viewport).not.toBeNull();
  if (!box || !viewport) return;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

type Surface = 'scanner' | 'operator';
type Viewport = (typeof viewports)[number];

async function checkLayout(page: Page, surface: Surface, pass: string, viewport: Viewport) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.emulateMedia({ colorScheme: viewport.scheme, reducedMotion: 'no-preference' });
  await gotoVisual(page, `/scan?visual=1&surface=${surface}&pass=${pass}`);
  const card = page.getByTestId('scan-result');
  // Machine load only: the gallery fetches ~150 chunks cold (none is the on-demand schema import), which outlasts 5 s on a busy runner.
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // A scanner device shows the verdict as a bottom sheet under the console floor and as a side pane from it (#1272 CF4c).
  const phone = surface === 'scanner' && viewport.width < CONSOLE_MIN_WIDTH;
  const sidePane = surface === 'scanner' && !phone;
  const cardBox = await card.boundingBox();
  expect(cardBox).not.toBeNull();
  if (phone) {
    // Camera-first: a handheld verdict is a bottom sheet joined to the input bar; the buddy steps aside.
    await expect(page.locator('.scan-buddy-seat')).toHaveCSS('opacity', '0');
    const dock = await page.locator('.scan-input-bar').boundingBox();
    expect(dock).not.toBeNull();
    if (cardBox && dock) expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(dock.y + 1);
  } else if (sidePane) {
    // The pane is a column at the right edge; the camera panel and its buddy keep the rest.
    const paneW = paneWidthFor(viewport.width) ?? 0;
    expect(cardBox?.x ?? 0).toBeGreaterThanOrEqual(viewport.width - paneW - 1);
  } else {
    // A verdict keeps the buddy; the card stops above its seat so they never overlap.
    // On a short screen (height <= 650) the seat is not drawn at all.
    if (viewport.height > 650)
      await expect(page.locator('.scan-buddy-seat')).toHaveCSS('opacity', '1');
    const seatBox = await page.locator('.scan-buddy-seat').boundingBox();
    if (viewport.height > 650) expect(seatBox).not.toBeNull();
    if (cardBox && seatBox) expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(seatBox.y + 1);
  }
  await expectWithinViewport(page, '.scan-result');
  await expectNoHorizontalOverflow(page);
  // A handheld's glance card keeps the verdict, who and one fact: the details are in the pass sheet.
  const glance = surface === 'scanner';
  if (pass === 'generic' && viewport.height <= 650 && !glance) {
    const body = page.locator('.scan-result-body');
    for (const value of ['Saturday eve', 'Gallery wing']) {
      const field = page.getByText(value, { exact: true });
      await field.scrollIntoViewIfNeeded();
      await expect(field).toBeInViewport({ ratio: 1 });
    }
    await body.evaluate((element) => {
      element.scrollTop = 0;
    });
  }
  if (pass === 'identity' && viewport.height <= 650) {
    // The verdict word is the headline; its line sits below it without overlap.
    const title = await page.locator('.scan-verdict-head h1').boundingBox();
    const sub = await page.locator('.scan-verdict-head p').first().boundingBox();
    expect(title).not.toBeNull();
    expect(sub).not.toBeNull();
    if (title && sub) expect(sub.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  }
  if (surface === 'operator' && viewport.width >= 900) {
    const resultBox = await card.boundingBox();
    const lookupBox = await page.getByRole('region', { name: 'Find a pass' }).boundingBox();
    expect(resultBox).not.toBeNull();
    expect(lookupBox).not.toBeNull();
    if (resultBox && lookupBox)
      expect(resultBox.x).toBeGreaterThanOrEqual(lookupBox.x + lookupBox.width - 1);
  }
  if (surface === 'operator') {
    // Under 900px the panel steps aside while a result shows, so the card never overlays it.
    const panel = page.getByRole('complementary', { name: 'Operator view' });
    if (viewport.width >= 900) await expect(panel).toBeVisible();
    else await expect(panel).toBeHidden();
    await expect(page.getByRole('region', { name: 'Session activity' })).toBeHidden();
  }
  await page.screenshot({
    path: test
      .info()
      .outputPath(`scan-visual-${surface}-${pass}-${viewport.width}x${viewport.height}.png`),
  });
}

async function checkWalletSheet(page: Page, surface: Surface, pass: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
  await gotoVisual(page, `/scan?visual=1&surface=${surface}&pass=${pass}`);
  await page.getByRole('button', { name: /^View pass$|\. Details$/ }).click();
  const preview = page.locator('.scan-pass-sheet');
  await expect(preview).toBeVisible();
  await expect
    .poll(async () => (await preview.boundingBox())?.x ?? Infinity)
    .toBeLessThanOrEqual(1);
  // The sheet slides up; wait for it to rest before measuring.
  await expect
    .poll(async () => {
      const box = await preview.boundingBox();
      return box ? box.y + box.height : Infinity;
    })
    .toBeLessThanOrEqual(845);
  await expectWithinViewport(page, '.scan-pass-sheet');
  await page.getByRole('button', { name: 'Show pass', exact: true }).click();
  await expect(page.locator('.pc-root')).toHaveAttribute('data-face', 'front');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: test.info().outputPath(`scan-visual-${surface}-${pass}-wallet-front.png`),
  });
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(page.locator('.pc-root')).toHaveAttribute('data-face', 'back');
  await page.screenshot({
    path: test.info().outputPath(`scan-visual-${surface}-${pass}-wallet-back.png`),
  });
}

// One test per size, and one per surface for the wallet sheet: each stays well inside the default
// timeout, and a failure names its size. A phone on its side is only for the scanner: the customer display stacks and scrolls under 700 px.
const sideways = { width: 667, height: 375, scheme: 'dark' as const };
for (const viewport of [...viewports, sideways]) {
  test(`scanner and operator pass layouts stay readable at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await serveVisualLogo(page);
    for (const surface of ['scanner', 'operator'] as const)
      for (const pass of passes) await checkLayout(page, surface, pass, viewport);
  });
}

for (const surface of ['scanner', 'operator'] as const) {
  test(`${surface} pass details sheet fits a phone and flips to the wallet back`, async ({
    page,
  }) => {
    await serveVisualLogo(page);
    for (const pass of passes) await checkWalletSheet(page, surface, pass);
  });
}

test('scan details remain reachable on compact screens', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await gotoVisual(page, '/scan?visual=1&surface=scanner&pass=generic');
  await expect(page.getByTestId('scan-result')).toHaveAttribute('data-density', 'glance');
  await page.getByRole('button', { name: /^View pass$|\. Details$/ }).click();
  const note = page.getByText('If the printed name differs, check with a supervisor.');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    animations: 'disabled',
    path: test.info().outputPath('scan-visual-generic-320x640-details-scroll.png'),
  });
  await gotoVisual(page, '/scan?visual=1&surface=scanner&pass=identity');
  await page.getByRole('button', { name: /^View pass$|\. Details$/ }).click();
  const memberId = page.getByText('NW-2048-771', { exact: true });
  await memberId.scrollIntoViewIfNeeded();
  await expect(memberId).toBeInViewport({ ratio: 1 });
  await expectNoHorizontalOverflow(page);
});
test('scan verdict motion respects the reduced-motion preference', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoVisual(page, '/scan?visual=1&surface=scanner&pass=event&phase=rising');
  const animationName = () =>
    page.locator('.scan-result').evaluate((element) => getComputedStyle(element).animationName);
  // The slide plays once; a card that replaces a settled one fades in place.
  await expect.poll(animationName).toMatch(/^scan-sheet-(in|swap)$/);
  await page.screenshot({ path: test.info().outputPath('scan-visual-verdict-motion.png') });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(animationName).toBe('none');
});

for (const pass of passes) {
  test(`customer screen for ${pass} stays pass-agnostic and legible across sizes`, async ({
    page,
  }) => {
    await serveVisualLogo(page);
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.emulateMedia({ colorScheme: viewport.scheme, reducedMotion: 'no-preference' });
      await gotoVisual(page, `/scan?visual=1&surface=customer&pass=${pass}`);
      await expect(page.getByTestId('duo-customer-display')).toHaveAttribute(
        'data-status',
        'accepted',
      );
      await expect(page.getByRole('heading', { name: 'Checked in' })).toBeVisible();
      await expect(page.getByText('Hi, Sam')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Refresh setup' })).toHaveCount(0);
      await expect(page.getByTestId('duo-customer-display')).not.toContainText(
        'Private pass holder',
      );
      await expectWithinViewport(page, '.cstage-copy');
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        animations: 'disabled',
        path: test
          .info()
          .outputPath(`scan-visual-customer-${pass}-${viewport.width}x${viewport.height}.png`),
      });
    }
  });
}

test('Duo customer display keeps its brand lockup and status clear in short and tall layouts', async ({
  page,
}) => {
  await serveVisualLogo(page);
  for (const viewport of viewports) {
    await page.emulateMedia({ colorScheme: viewport.scheme, reducedMotion: 'no-preference' });
    await gotoVisual(page, '/scan?visual=1&surface=duo&status=accepted');
    await expect(page.getByText('Northwind Live')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Checked in', exact: true })).toBeVisible();
    await expectWithinViewport(page, '.cstage-copy');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      animations: 'disabled',
      path: test.info().outputPath(`scan-visual-duo-${viewport.width}x${viewport.height}.png`),
    });
  }
});

// One VerdictCard, each tone, for each audience: staff (scanner, operator) name the reason, the
// public Screen is slate with no eyebrow and no reason.
const tones = [
  { kind: 'ok', status: 'accepted', signal: 'success' },
  { kind: 'heads_up', status: 'rejected', signal: 'slate' },
  { kind: 'refused', status: 'rejected', signal: 'slate' },
] as const;
for (const tone of tones) {
  test(`VerdictCard ${tone.kind} reads right for staff and for the public Screen`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    for (const surface of ['scanner', 'operator'] as const) {
      await gotoVisual(page, `/scan?visual=1&surface=${surface}&pass=identity&kind=${tone.kind}`);
      await expect(page.getByTestId('scan-result')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('scan-verdict')).toHaveAttribute('data-kind', tone.kind);
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        animations: 'disabled',
        path: test.info().outputPath(`scan-visual-verdict-${tone.kind}-${surface}.png`),
      });
    }
    await gotoVisual(page, `/scan?visual=1&surface=duo&status=${tone.status}`);
    const screen = page.getByTestId('duo-customer-display');
    await expect(screen).toHaveAttribute('data-signal', tone.signal);
    if (tone.signal === 'slate') {
      await expect(screen.locator('.cstage-eyebrow')).toHaveCount(0);
      await expect(screen).not.toContainText('Private pass holder');
    }
    await expectWithinViewport(page, '.cstage-copy');
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      animations: 'disabled',
      path: test.info().outputPath(`scan-visual-verdict-${tone.kind}-screen.png`),
    });
  });
}
