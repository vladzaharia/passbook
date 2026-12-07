import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { CUSTOMER_COPY } from '../src/shared/copy/scan-customer.ts';
import { ACCEPTED_CAP } from '../src/web/scan/screen-modules/types.ts';
import { type Api, recentAdminApi } from './helpers/api.ts';
import { makeKiosk, memberTemplate } from './helpers/kiosk.ts';
import { pairScanner } from './helpers/pair.ts';
import { readSeed } from './helpers/seed.ts';

test.describe.configure({ mode: 'serial' });

type Screen = { passes: { key: string; name: string }[]; more: number } & Record<string, unknown>;
type Patch = (screen: Screen | undefined) => Screen | undefined;

let api: Api;
let context: BrowserContext;
let page: Page;
let template: Awaited<ReturnType<typeof memberTemplate>>;
let orgId: string;
let served: Screen | undefined;

test.beforeAll(async () => {
  api = await recentAdminApi();
  orgId = readSeed().org.id;
  template = await memberTemplate(api, orgId);
});

test.afterAll(async () => {
  await api?.dispose();
});

test.afterEach(async () => {
  await context?.close();
});

/** A paired kiosk with a camera, reading its config through `patch` (identity: the server's own screen). */
async function lobbyWith(
  browser: Parameters<Parameters<typeof test>[2]>[0]['browser'],
  patch: Patch,
) {
  const kiosk = await makeKiosk(api, orgId, [template.id]);
  context = await browser.newContext({
    reducedMotion: 'reduce',
    viewport: { width: 1024, height: 768 },
  });
  // A blank camera feed: the Lobby only needs a camera to exist for How to scan and the forms it reads.
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 480;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      return canvas.captureStream(5);
    };
  });
  await context.route('**/api/v1/scan/kiosk/config', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    served = body.screen;
    const screen = patch(body.screen);
    if (screen) body.screen = screen;
    else delete body.screen;
    await route.fulfill({ response, json: body });
  });
  page = await context.newPage();
  await pairScanner(page, kiosk.code);
  await expect(page.getByTestId('kiosk-attract')).toBeVisible();
}

test('Accepted here lists the forms and the pass type the session takes, and How to scan the camera', async ({
  browser,
}) => {
  await lobbyWith(browser, (s) => s);
  const accepted = page.getByTestId('kiosk-accepted');
  await expect(accepted).toContainText(CUSTOMER_COPY.acceptedHere);
  await expect(accepted).toContainText(CUSTOMER_COPY.mediaWallet);
  await expect(accepted).toContainText(CUSTOMER_COPY.mediaPrint);
  await expect(accepted).not.toContainText(CUSTOMER_COPY.mediaTag);
  expect(served?.passes.length).toBeGreaterThan(0);
  await expect(accepted).toContainText(served?.passes[0]?.name ?? '');
  const howTo = page.getByTestId('kiosk-howto');
  await expect(howTo.getByRole('region', { name: CUSTOMER_COPY.howToScan })).toBeVisible();
  await expect(howTo).toContainText(CUSTOMER_COPY.wayCamera);
});

test('Accepted here counts the templates past the twelve the server lists', async ({ browser }) => {
  const listed = 12;
  const left = 3;
  await lobbyWith(browser, (s) => {
    const base = s?.passes[0];
    if (!s || !base) return s;
    const passes = Array.from({ length: listed }, (_, i) => ({
      ...base,
      key: i.toString(16).padStart(16, '0'),
      name: `Pass type ${i + 1}`,
    }));
    return { ...s, passes, more: left };
  });
  const section = page.getByTestId('kiosk-accepted').locator('section.sm-acc');
  const size = (await section.getAttribute('class'))?.includes('sm-acc-S') ? 'S' : 'L';
  const rest = listed - ACCEPTED_CAP[size] + left;
  const more = CUSTOMER_COPY.acceptedMore.replace('{n}', String(rest));
  if (size === 'S') await expect(section.locator('.sm-names')).toContainText(more);
  else
    await expect(section.getByRole('img')).toHaveAttribute(
      'aria-label',
      new RegExp(`, ${more.replace('+', '\\+')}$`),
    );
});

test('with no screen in the config the Lobby still shows the forms its own reader takes, with no pass types', async ({
  browser,
}) => {
  await lobbyWith(browser, () => undefined);
  const accepted = page.getByTestId('kiosk-accepted');
  await expect(accepted).toContainText(CUSTOMER_COPY.mediaWallet);
  await expect(accepted).toContainText(CUSTOMER_COPY.mediaPrint);
  await expect(accepted.locator('.sm-names')).toHaveCount(0);
  await expect(accepted).not.toContainText(/\+\d+ more/);
  await expect(page.getByTestId('kiosk-howto')).toContainText(CUSTOMER_COPY.wayCamera);
});
