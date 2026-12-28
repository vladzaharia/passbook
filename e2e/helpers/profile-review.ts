import { expect, type Page } from '@playwright/test';
import { BASE, recentAdminApi, uid } from './api.ts';
import { dismissTour } from './auth.ts';
import { apiSignedInAs, polaris, signInLinkAs } from './polaris.ts';

export const profile = '/api/v1/me/profile';
export const review = '/api/v1/users/profile-corrections';
const members = '/api/v1/platform/idp/groups/platform_admin/members';
export const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
export const key = () => ({ 'Idempotency-Key': uid('test-correction') });

export async function exampleAccount(label: string) {
  const sub = uid(label);
  await polaris('account', {
    sub,
    name: 'Test person',
    email: `${sub}@example.test`,
    groups:
      label === 'test-reviewer'
        ? ['passbook_console', 'passbook_platform_admins']
        : ['passbook_console'],
  });
  const account = await apiSignedInAs(sub, '/account');
  const {
    user: { id },
  } = await account.get<{ user: { id: string } }>('/api/v1/session');
  return { sub, account, id };
}
export async function openCase(page: Page, id: string, title = 'Birth date correction') {
  await page.goto(`/admin/users/${id}`);
  const heading = page.getByText('Identity review', { exact: true });
  await expect(heading).toBeVisible();
  await heading.locator('..').getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
}
export async function selectEvidence(page: Page, name: string) {
  await page.getByRole('combobox', { name: 'Evidence', exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}
export async function withReviewer(page: Page, check: () => Promise<void>) {
  if (new URL(BASE).hostname !== 'localhost') throw new Error('Use the isolated local E2E stack.');
  const director = await recentAdminApi();
  const reviewer = await exampleAccount('test-reviewer');
  await reviewer.account.dispose();
  let granted = false;
  let designated = false;
  try {
    const admin = await director.send<{ platformAdmin: boolean; group: string }>(
      'POST',
      members,
      { userId: reviewer.id },
      key(),
    );
    granted = admin.platformAdmin;
    expect(granted).toBe(true);
    expect(admin.group).toBe('external');
    const assignment = await director.send<{ active: boolean }>('POST', `${review}/reviewers`, {
      userId: reviewer.id,
      action: 'designate',
    });
    designated = assignment.active;
    expect(designated).toBe(true);
    await signInLinkAs(page, reviewer.sub);
    await page.goto('/auth/oidc/start?next=%2Fadmin');
    await page.waitForURL((url) => url.pathname.startsWith('/admin'));
    await dismissTour(page);
    const active = await (await page.request.get('/api/v1/session')).json();
    expect(active.user.id === reviewer.id).toBe(true);
    expect(active.roles).toContain('admin');
    await check();
  } finally {
    try {
      if (designated)
        await director.send('POST', `${review}/reviewers`, {
          userId: reviewer.id,
          action: 'revoke',
        });
    } finally {
      try {
        if (granted) await director.send('DELETE', `${members}/${reviewer.id}`, undefined, key());
      } finally {
        await polaris('owner-remove', { sub: reviewer.sub, group: 'passbook_platform_admins' });
        await director.dispose();
      }
    }
  }
}
