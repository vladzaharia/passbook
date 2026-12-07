import { expect, test } from '@playwright/test';
import { freshOrg, panel, startLesson, step } from './helpers.ts';

test.use({ storageState: 'e2e/.auth/admin.json' });
test.use({ trace: 'off' });
test.setTimeout(240_000);

test('invite-a-member: sends a practice invitation and Discard revokes it', async ({ page }) => {
  const { orgId, api } = await freshOrg(page, 'w2b');
  const pending = async () => {
    const res = (await api.send('GET', `/api/v1/orgs/${orgId}/invitations`, undefined)) as {
      items: { email: string; revokedAt: number | null; acceptedAt: number | null }[];
    };
    return res.items.filter(
      (i) => i.email === 'colleague@example.com' && !i.revokedAt && !i.acceptedAt,
    ).length;
  };
  try {
    await startLesson(page, `/admin/o/${orgId}/members`, /^Invite a member/);
    const wizard = page.getByRole('dialog', { name: 'Invite member' });

    await step(page, 'Invite member');
    await page.getByRole('button', { name: 'Invite member' }).first().click();
    await step(page, 'Who');
    await wizard.getByRole('textbox', { name: /^Emails/ }).fill('colleague@example.com');
    await wizard.getByRole('textbox', { name: /^Emails/ }).press('Enter');
    await step(page, 'On to access');
    await wizard.getByRole('button', { name: 'Next' }).click();
    await step(page, 'Pick a role');
    await wizard.getByRole('checkbox', { name: /^Issuer/ }).click();
    await step(page, 'Roles add up');
    await panel(page).getByRole('button', { name: 'Next' }).click();
    await step(page, 'On to review');
    await wizard.getByRole('button', { name: 'Next' }).click();
    await step(page, 'Review');
    await wizard.getByRole('button', { name: 'Send invitation' }).click();
    await wizard.getByRole('button', { name: 'Done' }).click();

    await expect(panel(page).getByText('Lesson done')).toBeVisible({ timeout: 30_000 });
    expect(await pending()).toBe(1);
    await panel(page).getByRole('button', { name: 'Discard' }).click();
    await expect.poll(pending, { timeout: 20_000 }).toBe(0);
  } finally {
    await api.dispose();
  }
});
