import { type Browser, expect, type Page, test } from '@playwright/test';
import { type Api, freshAdminApi, recentAdminState, uid } from './helpers/api.ts';
import { snapshotMail } from './helpers/mail.ts';
import {
  apiSignedInAs,
  drainUntil,
  nextInvite,
  POLARIS_ORIGIN,
  polaris,
  polarisGroups,
  signInLinkAs,
} from './helpers/polaris.ts';
import { readSeed } from './helpers/seed.ts';
import { stubTurnstile } from './helpers/turnstile.ts';

/**
 * New user wizard (provision-user design, U6): a platform admin sends an invitation from Users, the person follows the
 * emailed link, makes a Polaris ID in the mock, signs in and accepts. Variants: no organization, an existing one, a new one.
 */
test.describe.configure({ mode: 'serial' });

const run = uid('pu').replace(/[^a-z0-9]/g, '');
const email = (who: string) => `${who}.${run}@example.com`;
let admin: Api;

interface Memberships {
  items: { orgId: string; orgSlug: string; personal: boolean; roles: string[] }[];
}

test.afterAll(async () => await admin?.dispose());

/** The person follows the emailed link: makes a Polaris ID, signs in with it, accepts. */
async function followInvitation(
  browser: Browser,
  secret: string,
  address: string,
  developer = false,
) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await stubTurnstile(page);
  await page.goto(`/invite#${secret}`);
  await context.route(`${POLARIS_ORIGIN}/**`, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<title>Polaris ID</title><h1>Create your Polaris ID</h1>',
    }),
  );
  const tab = context.waitForEvent('page');
  await page.getByRole('button', { name: 'Create a Polaris ID' }).click();
  const opened = await tab;
  await opened.waitForURL(`${POLARIS_ORIGIN}/**`);
  const token = decodeURIComponent(new URL(opened.url()).pathname.replace('/st/', ''));
  const { sub } = await polaris<{ sub: string }>('signup', {
    token,
    email: address,
    name: 'Pat Person',
  });
  await signInLinkAs(page, sub);
  // The platform link enrols nobody at signup: this click confirms the address and grants the roles, then signs in.
  await page.getByRole('button', { name: 'Sign in with Polaris ID' }).click();
  await page.getByRole('button', { name: /^Accept/ }).click();
  // A newly granted group needs one more sign-in, which the page takes to Developers or the admin.
  await expect(page).toHaveURL(developer ? /\/developers/ : /\/admin/);
  await context.close();
  // The personal group reaches Polaris ID on the minute drain; the next sign-in makes the personal organization.
  await drainUntil(
    async () => (await polarisGroups(sub)).includes('passbook_personal'),
    'personal group',
  );
  return { sub, me: await apiSignedInAs(sub) };
}

async function sendFromWizard(browser: Browser, address: string, name: string) {
  const context = await browser.newContext({ storageState: await recentAdminState() });
  const page: Page = await context.newPage();
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'New user' }).click();
  const dialog = page.getByRole('dialog', { name: 'New user' });
  await dialog.getByLabel(/Email/).fill(address);
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByRole('checkbox', { name: 'Developer Access', exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Personal', exact: true }).click();
  // No Console Access, so the wizard has no organization step: Next lands on the review.
  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('heading', { name: 'Check and send' })).toBeVisible();
  const before = snapshotMail();
  await dialog.getByRole('button', { name: 'Send invitation' }).click();
  const done = page.getByRole('dialog', { name: 'Invitation sent' });
  await expect(done).toBeVisible();
  await expect(done.getByText(/^Sent to /)).toBeVisible();
  await expect(done.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
  await context.close();
  return before;
}

test('no organization: developer access and a personal organization', async ({ browser }) => {
  admin = await freshAdminApi(browser);
  const address = email('solo');
  const before = await sendFromWizard(browser, address, 'Pat Person');
  const secret = await nextInvite(before, 'p_');
  const { sub, me } = await followInvitation(browser, secret, address, true);
  expect(await polarisGroups(sub)).toContain('passbook_developers');
  const memberships = await me.get<Memberships>('/api/v1/orgs/memberships/me');
  expect(memberships.items.some((m) => m.personal)).toBe(true);
});

test('existing organization: the invited roles', async ({ browser }) => {
  admin = await freshAdminApi(browser);
  const org = readSeed().org;
  const address = email('member');
  const before = snapshotMail();
  await admin.send('POST', '/api/v1/platform/invitations', {
    email: address,
    groups: [],
    developer: false,
    support: false,
    personal: true,
    org: { mode: 'existing', orgId: org.id, roles: ['read_only'] },
  });
  const secret = await nextInvite(before, 'p_');
  const { me } = await followInvitation(browser, secret, address);
  const memberships = await me.get<Memberships>('/api/v1/orgs/memberships/me');
  expect(memberships.items.find((m) => m.orgId === org.id)?.roles).toEqual(['read_only']);
});

test('new organization: the person administers it', async ({ browser }) => {
  admin = await freshAdminApi(browser);
  const address = email('owner');
  const slug = `pu-${run}`.slice(0, 40);
  const before = snapshotMail();
  await admin.send('POST', '/api/v1/platform/invitations', {
    email: address,
    groups: [],
    developer: false,
    support: false,
    personal: true,
    org: { mode: 'new', name: 'Provision Gym', slug, preset: 'standard' },
  });
  const secret = await nextInvite(before, 'p_');
  const { me } = await followInvitation(browser, secret, address);
  const memberships = await me.get<Memberships>('/api/v1/orgs/memberships/me');
  expect(memberships.items.find((m) => m.orgSlug === slug)?.roles).toContain('org_admin');
});
