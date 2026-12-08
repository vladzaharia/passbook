import { expect, type Page, test } from '@playwright/test';
import { gotoVisual } from './helpers/visual.ts';

// The Lobby's scenes run on the built app under its production headers: Trusted Types required, style-src 'self'.
// jsdom enforces neither. The gallery's `.scenes` cases force the scenes level to 'lively' through the stage's prop.
// Needs the build: `WALLET_E2E_PREVIEW=1` (the dev server sends no CSP for the SPA).
test.use({ reducedMotion: 'no-preference', viewport: { width: 1024, height: 768 } });

async function arm(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __violations: string[] };
    w.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__violations.push(`${e.effectiveDirective} ${e.blockedURI} ${e.sample}`),
    );
  });
  const logged: string[] = [];
  page.on('console', (m) => {
    if (
      /Content Security Policy|trusted ?type|TrustedHTML|TrustedScript|error_stage\./i.test(
        m.text(),
      )
    )
      logged.push(m.text());
  });
  page.on('pageerror', (e) => logged.push(e.message));
  return logged;
}

for (const name of ['attract', 'welcome', 'help-coming']) {
  test(`the ${name} scene plays under the production headers`, async ({ page }) => {
    const logged = await arm(page);
    const res = await page.goto('/login');
    const csp = res?.headers()['content-security-policy'] ?? '';
    expect(csp, 'serve the build (WALLET_E2E_PREVIEW=1), as CI does').toContain(
      "require-trusted-types-for 'script'",
    );
    await gotoVisual(page, `/scan?visual=1&surface=kiosk&case=${name}.scenes`);
    const stage = page.locator('[data-screen-stage="lobby"]');
    await expect(stage).toBeAttached();
    // The live scene, not nothing: the rig draws the Buddy's parts once the chunks arrive.
    await expect
      .poll(() => stage.locator('svg *').count(), { timeout: 15_000 })
      .toBeGreaterThan(10);
    await page.waitForTimeout(1500);
    expect(
      await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations),
    ).toEqual([]);
    expect(logged).toEqual([]);
  });
}
