import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { BASE, GENERIC_BLUEPRINT, recentAdminApi, uid } from './helpers/api.ts';
import { test } from './helpers/recent-test.ts';
import { readSeed } from './helpers/seed.ts';
import { shots } from './helpers/shots.ts';

async function serious(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({ id: v.id, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) }));
}

/** Every finite animation (the #1242 lockup's word, entrances) is over; looping ones are left running. */
async function settled(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

/** Axe at the two ends of the widths, in both themes; the shots helper takes the pictures. */
async function check(page: Page, name: string) {
  // Settled: the step's entrance has finished before the pictures.
  await page.waitForTimeout(700);
  await shots(page, name);
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: scheme });
      // The layout swaps at a breakpoint and the lockup's entrance runs again; axe reads colours after it.
      await settled(page);
      expect(await serious(page), `${name} ${width} ${scheme}`).toEqual([]);
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** What the person sees, not the whole page: the bar's height and the sticky panel only show in the viewport. */
async function viewportShots(
  page: Page,
  name: string,
  size: readonly [number, number],
  scroll = 0,
) {
  const dir = process.env.D12_SHOTS ?? process.env.SHOTS_DIR;
  if (!dir) return;
  await page.setViewportSize({ width: size[0], height: size[1] });
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((y) => window.scrollTo(0, y), scroll);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/${name}-${size[0]}x${size[1]}-vp-${scheme}.png` });
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1440, height: 900 });
}

const next = (page: Page) => page.getByRole('button', { name: 'Next', exact: true }).click();

/** The wizard from Connect to Create, with a name. */
async function createThrough(page: Page, source: string, name: string) {
  const org = encodeURIComponent(readSeed().org.id);
  await page.goto(`/admin/o/${org}/connections/new?source=${source}`);
  await page.getByLabel(/^Name/).fill(name);
  return org;
}

const ORDER = (updatedAt: string) =>
  JSON.stringify({
    admin_graphql_api_id: 'gid://shopify/Order/820982911946154508',
    name: '#1001',
    order_number: 1001,
    email: 'maya@example.test',
    customer: { first_name: 'Maya', last_name: 'Chen' },
    current_total_price: '24.00',
    currency: 'USD',
    financial_status: 'paid',
    created_at: updatedAt,
    updated_at: updatedAt,
    line_items: [{ title: 'Day pass', quantity: 1 }],
  });

test('Shopify: create, paste the secret, a signed delivery is caught, finish', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const name = `E2E Shopify ${uid('s')}`;
  const org = await createThrough(page, 'shopify-orders', name);
  // Source is chosen by the link, so the wizard starts at Setup with its rail in two groups.
  await expect(page.getByRole('group', { name: 'In PassBook' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'In Shopify' })).toBeVisible();
  await expect(page.getByLabel(/^Signing secret/)).toHaveCount(0);
  // Objects, Mapping, Sync rules, Issuing, then Review.
  for (let i = 0; i < 5; i++) await next(page);
  await page.getByRole('button', { name: /^Create/ }).click();

  await page.waitForURL(/\/connections\/[^/]+\/setup$/);
  const id = new URL(page.url()).pathname.split('/').at(-2) as string;
  await expect(page.getByRole('heading', { name: 'Add it in Shopify', level: 2 })).toBeVisible();
  const url = `${BASE}/hooks/connections/${id}`;
  await expect(page.getByRole('button', { name: 'Copy endpoint URL' }).first()).toBeVisible();
  await check(page, 'webhook-connect');
  await viewportShots(page, 'webhook-connect', [390, 844]);
  await viewportShots(page, 'webhook-connect', [1440, 768], 500);

  await next(page);
  await expect(page.getByRole('heading', { name: 'Paste the secret', level: 2 })).toBeVisible();
  const secret = `shpss_${uid('k')}${'0'.repeat(12)}`;
  await page.getByLabel(/^Signing secret/).fill(secret);
  await check(page, 'webhook-secret');
  await page.getByRole('button', { name: 'Save secret' }).click();
  await next(page);

  await expect(page.getByRole('heading', { name: 'Send a test', level: 2 })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Listening · nothing yet', level: 4 }),
  ).toBeVisible();
  await check(page, 'webhook-listening');
  await viewportShots(page, 'webhook-listening', [390, 844]);

  // What Shopify sends: the raw body, its base64 HMAC and the topic.
  const body = ORDER(new Date().toISOString());
  const res = await page.request.post(url, {
    headers: {
      'content-type': 'application/json',
      'x-shopify-topic': 'orders/create',
      'x-shopify-hmac-sha256': createHmac('sha256', secret).update(body).digest('base64'),
    },
    data: body,
  });
  expect(res.ok()).toBe(true);

  await expect(page.getByRole('heading', { name: 'Signed delivery seen', level: 4 })).toBeVisible({
    timeout: 20_000,
  });
  await check(page, 'webhook-caught');
  await viewportShots(page, 'webhook-caught', [390, 844]);
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByRole('heading', { name: 'Shopify is sending' })).toBeVisible();
  await check(page, 'webhook-finish');
  await page.getByRole('button', { name: 'Open connection' }).click();
  await page.waitForURL((u) => u.pathname === `/admin/o/${org}/connections/${id}`);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  const api = await recentAdminApi();
  await api.send('DELETE', `/api/v1/connections/${id}`);
  await api.dispose();
});

test('Custom: the payload shape and its example, then the secret and the send snippets', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const name = `E2E Custom ${uid('c')}`;
  await createThrough(page, 'custom', name);
  await page.getByLabel('Records', { exact: true }).fill('/items');
  await expect(page.getByText(/"items": \[/).first()).toBeVisible();
  await check(page, 'webhook-custom-setup');
  // Objects, Mapping, Sync rules, Issuing, then Review.
  for (let i = 0; i < 5; i++) await next(page);
  await page.getByRole('button', { name: /^Create/ }).click();

  await page.waitForURL(/\/connections\/[^/]+\/setup$/);
  const id = new URL(page.url()).pathname.split('/').at(-2) as string;
  // PassBook made this secret: it comes first, and is shown once.
  await expect(page.getByRole('heading', { name: 'Copy the secret', level: 2 })).toBeVisible();
  await check(page, 'webhook-custom-secret');
  await page.getByRole('checkbox', { name: 'I saved the secret' }).check();
  await next(page);
  await expect(page.getByRole('heading', { name: 'Sign and send', level: 2 })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'curl' })).toBeVisible();
  await check(page, 'webhook-custom-connect');

  // Leaving setup: the connection page leads with the same live check and a way back.
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Leave', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish setup' })).toBeVisible();
  await expect(page.getByText('Listening for your system').first()).toBeVisible();
  await check(page, 'webhook-awaiting');

  const api = await recentAdminApi();
  await api.send('DELETE', `/api/v1/connections/${id}`);
  await api.dispose();
});

test('Shopify: an accepted delivery whose work failed reads Accepted, not issued, with Open failures', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const org = readSeed().org.id;
  const api = await recentAdminApi();
  const secret = `shpss_${uid('n')}${'0'.repeat(12)}`;
  // A template with no approved release: the order is read, and its pass waits for a release (blocked).
  const template = await api.send(
    'POST',
    `/api/v1/templates/${encodeURIComponent(GENERIC_BLUEPRINT)}/clone`,
    { orgId: org, name: `E2E Unreleased ${uid('t')}` },
  );
  const required: string[] = template.inputSchema?.required ?? [];
  const made = await api.send('POST', '/api/v1/connections', {
    orgId: org,
    connectorType: 'webhook-push',
    name: `E2E Shopify ${uid('x')}`,
    config: { recipe: 'shopify-orders' },
    mode: 'webhook',
    webhookSecret: secret,
    defaultTemplateId: template.id,
    autoCreate: true,
    holderEmailField: '/email',
    mapping: Object.fromEntries(required.map((k) => [k, { from: '/orderName' }])),
  });
  const id = made.id as string;
  try {
    await page.goto(`/admin/o/${encodeURIComponent(org)}/connections/${id}/setup`);
    await expect(page.getByRole('heading', { name: 'Send a test', level: 2 })).toBeVisible();
    const body = ORDER(new Date().toISOString());
    const res = await page.request.post(`${BASE}/hooks/connections/${id}`, {
      headers: {
        'content-type': 'application/json',
        'x-shopify-topic': 'orders/create',
        'x-shopify-hmac-sha256': createHmac('sha256', secret).update(body).digest('base64'),
      },
      data: body,
    });
    expect(res.ok()).toBe(true);
    await expect(page.getByRole('button', { name: 'Open failures' })).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.getByText('Accepted, not issued').first()).toBeVisible();
    await page.waitForTimeout(700);
    await check(page, 'webhook-not-issued');
  } finally {
    await api.send('DELETE', `/api/v1/connections/${id}`);
    await api.dispose();
  }
});

test('Shopify: the panel clock survives a resize; a failed check and a pause show in the strip', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  // Installed before the panel mounts: its 3 and 15 minute timers are made on the fake clock.
  await page.clock.install();
  await createThrough(page, 'shopify-orders', `E2E Chip ${uid('c')}`);
  for (let i = 0; i < 5; i++) await next(page);
  await page.getByRole('button', { name: /^Create/ }).click();
  await page.waitForURL(/\/connections\/[^/]+\/setup$/);
  await expect(page.getByRole('heading', { name: 'Add it in Shopify', level: 2 })).toBeVisible();
  await next(page);
  await expect(page.getByRole('heading', { name: 'Paste the secret', level: 2 })).toBeVisible();
  await page.getByLabel(/^Signing secret/).fill(`shpss_${uid('k')}${'0'.repeat(12)}`);
  await page.getByRole('button', { name: 'Save secret' }).click();
  await next(page);
  await expect(page.getByRole('heading', { name: 'Send a test', level: 2 })).toBeVisible();

  const widths = [
    [834, 1112],
    [390, 844],
    [1440, 900],
  ] as const;
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(60_000);
  }
  // Three minutes across three widths: the slow notice means no resize restarted the clock.
  await expect(page.getByRole('heading', { name: 'Nothing arrived yet', level: 4 })).toBeVisible();
  await check(page, 'chip-resize-midlisten');

  // The 15-minute pause lands on the clock started before the resizes.
  await page.clock.runFor(13 * 60_000);
  await expect(page.getByRole('heading', { name: 'Paused listening', level: 4 })).toBeVisible();
  for (const [width, height] of widths) {
    await page.setViewportSize({ width, height });
    await expect(page.getByText('Listening ·', { exact: false })).toHaveCount(0);
    await shots(page, 'chip-paused');
  }
});

test('Shopify: a failed arrivals check reads as such, not Listening', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await createThrough(page, 'shopify-orders', `E2E Chip ${uid('e')}`);
  for (let i = 0; i < 5; i++) await next(page);
  await page.getByRole('button', { name: /^Create/ }).click();
  await page.waitForURL(/\/connections\/[^/]+\/setup$/);
  await page.route('**/webhook-arrivals*', (r) =>
    r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
  );
  await expect(page.getByRole('heading', { name: 'Add it in Shopify', level: 2 })).toBeVisible();
  await next(page);
  await page.getByLabel(/^Signing secret/).fill(`shpss_${uid('k')}${'0'.repeat(12)}`);
  await page.getByRole('button', { name: 'Save secret' }).click();
  await next(page);
  await expect(
    page.getByRole('status').filter({ hasText: "Couldn't check for deliveries" }),
  ).toBeVisible();
  await shots(page, 'chip-errored');
});
