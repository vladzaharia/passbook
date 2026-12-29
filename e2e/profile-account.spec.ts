import { expect, type Page, test } from '@playwright/test';
import { uid } from './helpers/api.ts';
import { polaris, signInLinkAs } from './helpers/polaris.ts';

test.use({ trace: 'off', screenshot: 'off' });

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function signIn(page: Page, sub: string) {
  await signInLinkAs(page, sub);
  await page.goto('/auth/oidc/start?next=%2Faccount');
  await page.waitForURL((url) => url.pathname === '/account');
  await button(page, 'Show personal details').click();
}

async function changeName(page: Page, label: string, value: string) {
  await button(page, label).click();
  await page.getByRole('textbox', { name: 'Preferred name', exact: true }).fill(value);
  await button(page, 'Save name').click();
  await expect(page.getByText(value, { exact: true })).toBeVisible();
}

test('my profile follows my account, keeps prior names private and locks a confirmed birth date', async ({
  page,
  browser,
}) => {
  const sub = uid('profile-owner');
  await polaris('account', {
    sub,
    name: 'Test owner',
    email: `${sub}@example.test`,
    groups: ['passbook_console'],
  });
  await signIn(page, sub);
  await changeName(page, 'Add preferred name', 'Alex River');
  await changeName(page, 'Edit preferred name', 'Alex Forest');
  await button(page, 'Add date of birth').click();
  await page.getByLabel('Date of birth', { exact: true }).fill('1998-04-30');
  await button(page, 'Review date').click();
  await button(page, 'Set date of birth').click();
  await expect(button(page, 'Review date of birth')).toBeVisible();
  await button(page, 'Hide personal details').click();
  await expect(page.getByText('Alex Forest', { exact: true })).toHaveCount(0);

  const second = await browser.newContext();
  try {
    const other = await second.newPage();
    await signIn(other, sub);
    await expect(other.getByText('Alex Forest', { exact: true })).toBeVisible();
    await expect(other.getByText('Alex River', { exact: true })).toHaveCount(0);
    await button(other, 'History').click();
    const history = other.getByRole('dialog', { name: 'Preferred name history' });
    await expect(history).toContainText('Alex River');
    await other.keyboard.press('Escape');
    await expect(history).toHaveCount(0);
    await button(other, 'Review date of birth').click();
    await expect(button(other, 'Request correction')).toBeVisible();
    await other.getByLabel('Correct date of birth', { exact: true }).fill('1998-04-29');
    await button(other, 'Request correction').click();
    await expect(other.getByRole('dialog').getByText('Pending review')).toBeVisible();
    await expect(button(other, 'Set date of birth')).toHaveCount(0);
  } finally {
    await second.close();
  }
});
