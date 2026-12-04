import { expect, type Page } from '@playwright/test';
import { type Role, startOidcAs } from './auth.ts';
import { continueWithEmail } from './holder.ts';
import { signInLinkAs } from './polaris.ts';
import { sandboxOrgId } from './sandbox.ts';
import { stubTurnstile } from './turnstile.ts';

/** The mock accounts a spec signs in as through the card (test/mock-oidc/server.ts). */
const ACCOUNT = {
  builder: { sub: 'e2e-builder', email: 'builder@example.test' },
  admin: { sub: 'e2e-admin', email: 'admin@example.test' },
} as const;

/**
 * Signs in through the email-first card, as a person does: the Sign in link when the page shows one,
 * the address, Continue, and the mock Polaris ID. The card sends only an address that already has a
 * Polaris ID account to its provider, so an account no earlier spec signed in as gets one first,
 * in a context of its own.
 */
export async function signInThroughCard(page: Page, role: keyof typeof ACCOUNT = 'builder') {
  const { sub, email } = ACCOUNT[role];
  await stubTurnstile(page);
  if (role === 'builder') {
    const first = await page.context().browser()?.newContext();
    if (first) {
      await startOidcAs(await first.newPage(), role as Role);
      await first.close();
    }
  }
  await signInLinkAs(page, sub);
  if (new URL(page.url()).pathname !== '/login')
    await page.locator('main').getByRole('link', { name: 'Sign in', exact: true }).click();
  await continueWithEmail(page, email);
}

interface SignInOptions {
  /** Wait for the sandbox and make sure it has a key, which the Workbench token needs. */
  key?: boolean;
  /** Set a 1440x900 viewport after sign-in; the shell's tool area shows from desktop width. */
  desktop?: boolean;
}

/** Signs the builder in through the Workbench quickstart and makes the sandbox if the account has none. */
export async function signInToWorkbench(
  page: Page,
  { key = false, desktop = true }: SignInOptions = {},
) {
  await page.goto('/workbench/quickstart');
  await signInThroughCard(page);
  await expect(page).toHaveURL((u) => u.pathname === '/workbench/quickstart');
  if (desktop) await page.setViewportSize({ width: 1440, height: 900 });
  const create = page.getByRole('button', { name: 'Create sandbox' });
  // A track already done (an earlier spec's pass) opens on the Done page, with neither.
  await create
    .or(page.getByRole('radio', { name: 'Run here' }))
    .or(page.locator('.qs-done'))
    .waitFor();
  if (await create.isVisible({ timeout: 3000 }).catch(() => false)) {
    await create.click();
    // Specs that go on to use the token keep the long wait; the others keep the repo default.
    await expect(page.locator('.qs-env-v')).toContainText(
      /PASSBOOK_KEY=pbp_test_/,
      key ? { timeout: 90_000 } : undefined,
    );
  }
  if (!key) return;
  await expect.poll(() => sandboxOrgId(page).catch(() => ''), { timeout: 60_000 }).not.toBe('');
  // A sandbox made by an earlier run of this server may have no key yet: the Workbench token needs one.
  await page.evaluate(async () => {
    const me = (await (await fetch('/api/v1/session')).json()) as { csrfToken: string };
    await fetch('/api/v1/developer/sandbox/key', {
      method: 'POST',
      headers: { accept: 'application/json', 'x-csrf-token': me.csrfToken },
    });
  });
}
