import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { AssignedCarrierSchema, CommissionedSchema } from '../src/shared/contracts/carriers.ts';
import { RecordAssignmentSchema } from '../src/shared/contracts/record-assignments.ts';
import { apiFrom, createPass } from './helpers/api.ts';
import { signInAs } from './helpers/auth.ts';
import { readSeed } from './helpers/seed.ts';

test('a Test issuer registers blank Basic stock, lends one card and exports only the assigned pass', async ({
  page,
}) => {
  const { org } = readSeed();
  const uid = `04${randomBytes(6).toString('hex')}`;
  await page.addInitScript(() => localStorage.setItem('passbook-mode', 'test'));
  await signInAs(page, 'admin', '/admin');
  const pass = await createPass(await apiFrom(page.request), org.id, { mode: 'test' });
  const base = `/api/v1/nfc/orgs/${org.id}/carriers`;
  const post = (path: string) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && new URL(response.url()).pathname === path,
    );
  const choose = async (name: string, value: string) => {
    await page.getByRole('combobox', { name, exact: true }).click();
    await page.getByRole('option', { name: value, exact: true }).click();
  };

  await page.goto(`/admin/scanning?orgId=${org.id}&tab=tags`);
  await page.getByRole('button', { name: 'Register blank card' }).click();
  const form = page.getByRole('dialog', { name: 'Register blank card' });
  await form.getByRole('textbox', { name: 'Tag ID' }).fill(uid);
  await form.getByRole('textbox', { name: 'Lot ID' }).fill('Batch-05');
  await form.getByRole('checkbox', { name: 'Verified blank stock' }).click();
  const registered = post(base);
  await form.getByRole('button', { name: 'Register card' }).click();
  const response = await registered;
  expect(response.status()).toBe(200);
  const stock = CommissionedSchema.parse(await response.json());
  if (!stock.hint) throw new Error('The new inventory item needs an issuer code.');
  const receipt = page.getByRole('dialog', { name: 'Test stock registered' });
  await expect(receipt).toContainText(stock.hint);
  await expect(receipt).not.toContainText(uid, { ignoreCase: true });
  await receipt.getByRole('button', { name: 'Done' }).click();

  await page.goto(`/admin/passes/${pass.id}?orgId=${org.id}`);
  await page.getByRole('tab', { name: 'Holder', exact: true }).click();
  const nfc = page.getByRole('switch', { name: 'Linked NFC' });
  await expect(nfc).not.toBeChecked();
  const issueCard = page.getByRole('button', { name: 'Issue card', exact: true });
  await expect(issueCard).toHaveCount(0);
  await nfc.click();
  await expect(nfc).toBeChecked();
  await issueCard.click();
  await choose('Prepared card', `Basic · •• ${stock.hint}`);
  await choose('Assignment', 'Loan');
  const issue = page.getByRole('dialog', { name: 'Issue Test card' });
  const submit = issue.getByRole('button', { name: 'Issue card' });
  await expect(submit).toBeDisabled();
  const future = new Date(Date.now() + 2 * 86_400_000);
  await issue.getByLabel('Expires').fill(future.toISOString().slice(0, 16));
  const assigned = post(`${base}/issues`);
  await submit.click();
  const answer = await assigned;
  expect(answer.status()).toBe(200);
  const loan = AssignedCarrierSchema.parse(await answer.json());
  await page
    .getByRole('dialog', { name: 'Card issued' })
    .getByRole('button', { name: 'Done' })
    .click();

  await page.getByRole('button', { name: 'Export assignment' }).click();
  await choose('Card hint', stock.hint);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download JSON' }).click();
  const file = await downloaded;
  try {
    expect(file.suggestedFilename()).toBe(`passbook-assignment-${stock.hint}.json`);
    const data = await readFile(await file.path(), 'utf8');
    expect(data.toLowerCase()).not.toContain(uid);
    expect(RecordAssignmentSchema.parse(JSON.parse(data))).toMatchObject({
      orgId: org.id,
      passId: pass.id,
      bindingId: loan.bindingId,
      assignmentId: loan.assignmentId,
      assignmentGeneration: loan.generation,
      hint: stock.hint,
    });
  } finally {
    await file.delete();
  }
});
