import { expect, type Page, test } from '@playwright/test';

// The SPA's production CSP (public/_headers) requires Trusted Types and allows style-src 'self' only. jsdom
// enforces neither, and the config's reduced motion keeps the error scenes and the logo hello from starting,
// so this spec lets the motion run on the built app and fails on any violation. CI serves the build
// (WALLET_E2E_PREVIEW=1); the vite dev server sends no CSP for the SPA, so the header is asserted first.
test.use({ reducedMotion: 'no-preference' });

interface Seen {
  violations: string[];
  logo: (string | null)[];
  lockup: (string | null)[];
  tucks: number;
}

async function arm(page: Page) {
  await page.addInitScript(() => {
    const seen = { violations: [], logo: [], lockup: [], tucks: 0 } as {
      violations: string[];
      logo: (string | null)[];
      lockup: (string | null)[];
      tucks: number;
    };
    (window as unknown as { __seen: typeof seen }).__seen = seen;
    document.addEventListener('securitypolicyviolation', (e) =>
      seen.violations.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sample}`),
    );
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as Element;
        if (r.type === 'attributes' && r.attributeName === 'data-logo-motion')
          seen.logo.push(el.getAttribute('data-logo-motion'));
        if (r.type === 'attributes' && r.attributeName === 'data-motion')
          seen.lockup.push(el.getAttribute('data-motion'));
        for (const n of r.addedNodes)
          if (n instanceof Element && n.classList.contains('ec-stage-leaving')) seen.tucks++;
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-logo-motion', 'data-motion'],
    });
  });
}

/** CSP and Trusted Types refusals from the console, uncaught errors and the stage's failure codes. */
function watch(page: Page): string[] {
  const found: string[] = [];
  page.on('console', (m) => {
    if (
      /Content Security Policy|trusted ?type|TrustedHTML|TrustedScript|error_stage\./i.test(
        m.text(),
      )
    )
      found.push(m.text());
  });
  page.on('pageerror', (e) => found.push(e.message));
  return found;
}

const seen = (page: Page) => page.evaluate(() => (window as unknown as { __seen: Seen }).__seen);

async function underProductionCsp(page: Page, path: string) {
  const res = await page.goto(path);
  const csp = res?.headers()['content-security-policy'] ?? '';
  expect(csp, 'serve the build (WALLET_E2E_PREVIEW=1), as CI does').toContain(
    "require-trusted-types-for 'script'",
  );
  expect(csp).toContain("style-src 'self'");
}

test('a 404 plays its scene in and tucks it out under the production CSP', async ({ page }) => {
  await arm(page);
  const logged = watch(page);
  await underProductionCsp(page, '/login');
  await expect(page.getByRole('main')).toBeVisible();
  await page.waitForLoadState('load');
  // The init script resets the record on the next load, so read this page's first.
  expect((await seen(page)).violations, '/login').toEqual([]);
  expect(logged, '/login').toEqual([]);

  await underProductionCsp(page, '/does-not-exist');
  const stage = page.locator('[data-error-stage="not-found"][data-live]');
  await expect(stage).toBeAttached();
  // The live scene, not the still: the rig's root holds the Buddy's drawn parts.
  expect(await stage.locator(':scope > .es svg *').count()).toBeGreaterThan(10);

  // Leave in the app (no document load): the scene moves to an overlay, tucks and is removed.
  await page.evaluate(() => {
    history.pushState(null, '', '/login');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(async () => (await seen(page)).tucks).toBe(1);
  await expect(page.locator('.ec-stage-leaving')).toHaveCount(0);
  const after = await seen(page);
  expect(after.tucks).toBe(1);
  expect(after.violations).toEqual([]);
  expect(logged).toEqual([]);
});

test.describe('console', () => {
  test.use({ storageState: 'e2e/.auth/admin.json' });
  test('the logo hello and the lockup bar and word run under the production CSP', async ({
    page,
  }) => {
    await arm(page);
    const logged = watch(page);
    await underProductionCsp(page, '/admin');
    await expect(page.getByRole('main')).toBeVisible();
    // Played (onStart clears the wait), then at rest with nothing left on the mark.
    await expect.poll(async () => (await seen(page)).logo).toContain('');
    await expect(page.locator('[data-logo-motion]')).toHaveCount(0);
    // The bar and word hold while the mark plays, then say hello and settle.
    await expect.poll(async () => (await seen(page)).lockup).toContain('hello');
    expect((await seen(page)).violations).toEqual([]);
    expect(logged).toEqual([]);
  });
});
