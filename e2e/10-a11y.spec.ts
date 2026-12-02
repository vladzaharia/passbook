import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { apiAs, createPass } from './helpers/api.ts';
import { readSeed } from './helpers/seed.ts';
import { stubTurnstile } from './helpers/turnstile.ts';
import { gotoVisual } from './helpers/visual.ts';

async function seriousViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes
        .slice(0, 4)
        .map((n) => `${n.target.join(' ')} :: ${n.failureSummary?.split('\n')[1] ?? ''}`),
    }));
}

const settle = async (page: Page, ready: () => Promise<void>) => {
  await ready();
  // Images (pass art) finish loading so contrast and alt checks see the final page.
  await page.waitForFunction(() => [...document.images].every((img) => img.complete));
  // Data calls finish, then every enter fade (.wl-state, mounted after a failed call too) runs to
  // the end, or axe reads half-opaque text as low contrast.
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) => a.effect?.getComputedTiming().iterations === Infinity || a.playState === 'finished',
      ),
  );
};

test.describe('admin', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' });
  let passId = '';
  test.beforeAll(async () => {
    const api = await apiAs('admin');
    passId = (await createPass(api, readSeed().org.id, { email: 'a11y@example.test' })).id;
    await api.dispose();
  });

  const pages: [string, () => string, RegExp][] = [
    ['overview', () => '/admin', /Overview/],
    ['passes list', () => `/admin/passes?orgId=${encodeURIComponent(readSeed().org.id)}`, /Passes/],
    [
      'pass detail',
      () => `/admin/passes/${passId}?orgId=${encodeURIComponent(readSeed().org.id)}`,
      /Member|Name|Holder/,
    ],
    [
      'templates',
      () => `/admin/templates?orgId=${encodeURIComponent(readSeed().org.id)}`,
      /Templates/,
    ],
    [
      'connections',
      () => `/admin/connections?orgId=${encodeURIComponent(readSeed().org.id)}`,
      /Connections/,
    ],
    ['status', () => '/admin/status', /status/i],
    ['settings', () => '/admin/settings', /settings/i],
    ['audit', () => '/admin/audit', /Audit/],
    ['users', () => '/admin/users', /Users/],
    ['orgs', () => '/admin/orgs', /organization/i],
    ['wallet accounts', () => '/admin/platform/wallet-accounts', /Wallet accounts/],
    ['api keys', () => '/admin/api-keys', /API keys/],
  ];
  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, path, heading] of pages) {
      test(`${name} has no serious or critical violations (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto(path());
        // The route's chunks arrive after `load`; on CI some stalled past the 5 s the heading check
        // allows (2026-12-01, audit dark). Wait for the requests to finish, not for a clock.
        await page.waitForLoadState('networkidle');
        await settle(page, () => expect(page.getByText(heading).first()).toBeVisible());
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
  }
});

test.describe('portal', () => {
  test.use({ storageState: 'e2e/.auth/user.json' });
  test('portal home has no serious or critical violations', async ({ page }) => {
    await page.goto('/');
    await settle(page, () =>
      expect(page.getByRole('heading', { name: 'My passes' })).toBeVisible(),
    );
    expect(await seriousViolations(page)).toEqual([]);
  });
});

test('login has no serious or critical violations', async ({ page }) => {
  await stubTurnstile(page);
  await page.goto('/login');
  await settle(page, () => expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible());
  expect(await seriousViolations(page)).toEqual([]);
});

test.describe('scan VerdictCard', () => {
  const cards = [
    ['ok', '&kind=ok'],
    ['held', '&kind=heads_up'],
    ['refused', '&kind=refused'],
  ] as const;
  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, query] of cards) {
      test(`${name} card has no serious or critical violations (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
        await gotoVisual(page, `/scan?visual=1&surface=scanner&pass=identity${query}`);
        await settle(page, () => expect(page.getByTestId('scan-result')).toBeVisible());
        expect(await seriousViolations(page)).toEqual([]);
      });
    }
    test(`public Screen card has no serious or critical violations (${scheme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await gotoVisual(page, '/scan?visual=1&surface=duo&status=rejected');
      await settle(page, () => expect(page.getByTestId('duo-customer-display')).toBeVisible());
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});
