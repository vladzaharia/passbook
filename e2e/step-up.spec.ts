import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { stateFile } from './helpers/auth.ts';
import { readSeed } from './helpers/seed.ts';
import { goStale, keepSignedIn, routeSignIn, sessionUserId } from './helpers/step-up.ts';

/**
 * The step-up flow end to end (step-up design section 6): a stale session asks, the dialog opens and the
 * sign-in runs in its own window or, when that is blocked, as a full-page redirect. The mock OIDC provider
 * signs in the same person, an old auth_time (`mock_ignore_max_age`), or another account.
 */
test.describe.configure({ mode: 'serial' });

const SETUP_URL = '/admin/platform/polaris-id?tab=setup';
const dialogOf = (page: Page) => page.locator('[data-step-up]');

/** The admin in a fresh context whose session has an unknown sign-in time. */
async function staleAdmin(
  browser: Browser,
  options?: Parameters<typeof routeSignIn>[1],
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ storageState: stateFile('admin') });
  const page = await context.newPage();
  await page.goto('/admin');
  await goStale(page);
  await routeSignIn(context, options);
  return { context, page };
}

/** Apply on the Polaris ID set up tab: confirm, and the stale session is asked to sign in again. */
async function applyAndGetAsked(page: Page) {
  // The mock Polaris ID has no SCIM endpoint, so the real set up read reports the binding unreachable and
  // Apply stays off. Only the read is patched; the Apply POST and its step-up check are the server's own.
  await page.route('**/api/v1/platform/idp/setup', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as {
      items: { key: string; status: string; reason?: string }[];
    };
    const items = body.items.map((i) => (i.key === 'binding' ? { key: i.key, status: 'done' } : i));
    return route.fulfill({ response: res, json: { ...body, items } });
  });
  await page.goto(SETUP_URL);
  const apply = page.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled();
  await apply.click();
  await page
    .getByRole('alertdialog', { name: 'Apply set up?' })
    .getByRole('button', { name: 'Apply', exact: true })
    .click();
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'asked');
}

const setupPosts = (page: Page): string[] => {
  const posts: string[] = [];
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/v1/platform/idp/setup'
    )
      posts.push(request.postData() ?? '');
  });
  return posts;
};

test('a stale Apply opens the sign-in window, shows Confirmed and one click runs Apply again once', async ({
  browser,
}) => {
  const { context, page } = await staleAdmin(browser);
  const posts = setupPosts(page);
  await applyAndGetAsked(page);
  expect(posts).toHaveLength(1);

  const popup = context.waitForEvent('page');
  await dialogOf(page).getByRole('button', { name: 'Continue with Polaris ID' }).click();
  await popup;
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'confirmed');
  expect(posts).toHaveLength(1);

  const second = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/platform/idp/setup',
  );
  await dialogOf(page).getByRole('button', { name: 'Apply', exact: true }).click();
  expect(((await (await second).json()) as { code?: string }).code).not.toBe('STEP_UP_REQUIRED');
  await expect(dialogOf(page)).toHaveCount(0);
  expect(posts).toHaveLength(2);
  expect(JSON.parse(posts[1] as string)).toMatchObject({ dryRun: false });
  await keepSignedIn(page, 'admin');
  await context.close();
});

test('a blocked sign-in window falls back to a redirect and the typed draft comes back', async ({
  browser,
}) => {
  const { context, page } = await staleAdmin(browser);
  await page.addInitScript(() => {
    window.open = () => null;
  });
  const org = encodeURIComponent(readSeed().org.id);
  const wizard = `/admin/o/${org}/connections/new?source=outbound&mode=test`;
  const url = `https://hooks.example.com/hooks/step-up-${Date.now()}`;
  await page.goto(wizard);
  const field = page.getByRole('textbox', { name: /URL/ });
  await field.fill(url);
  // The URL's dry run on blur is already a gated write, so a stale session is asked right there.
  await field.blur();
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'asked');
  await dialogOf(page).getByRole('button', { name: 'Continue with Polaris ID' }).click();
  await page.waitForURL((u) => u.pathname === new URL(wizard, u).pathname);
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'confirmed');
  // The open dialog hides the page from the accessibility tree: close it, then read the field.
  await dialogOf(page).getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('textbox', { name: /URL/ })).toHaveValue(url);
  await keepSignedIn(page, 'admin');
  await context.close();
});

test('a sign-in that ignored max_age shows Not confirmed', async ({ browser }) => {
  const { context, page } = await staleAdmin(browser, { ignoreMaxAge: true });
  await applyAndGetAsked(page);
  const popup = context.waitForEvent('page');
  await dialogOf(page).getByRole('button', { name: 'Continue with Polaris ID' }).click();
  await popup;
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'not_confirmed');
  // #1238: the security band and the title both say it.
  await expect(dialogOf(page).getByText('Not confirmed', { exact: true })).toHaveCount(2);
  await expect(dialogOf(page).getByText('Not confirmed', { exact: true }).first()).toBeVisible();
  await context.close();
});

test('a sign-in as another account shows Different account and keeps the original session', async ({
  browser,
}) => {
  const { context, page } = await staleAdmin(browser, { as: 'user' });
  const before = await sessionUserId(page);
  await applyAndGetAsked(page);
  const popup = context.waitForEvent('page');
  await dialogOf(page).getByRole('button', { name: 'Continue with Polaris ID' }).click();
  const window = await popup;
  await expect(window.getByText('Different account', { exact: true }).first()).toBeVisible();
  await expect(dialogOf(page)).toHaveAttribute('data-step-up', 'wrong_account');
  expect(await sessionUserId(page)).toBe(before);
  await context.close();
});
