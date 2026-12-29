import { expect, test } from '@playwright/test';
import { sharingPolicyFixture } from '../src/worker/modules/passes/profile-policies-test-fixture.ts';
import { apiAs, apiFrom, createPass, uid } from './helpers/api.ts';
import { stateFile } from './helpers/auth.ts';
import { readSeed } from './helpers/seed.ts';

test.use({ storageState: stateFile('user') });

test('a Test beneficiary can review and withdraw one issuer request, privately', async ({
  page,
}) => {
  const admin = await apiAs('admin');
  const outsider = await apiAs('reviewer');
  const holder = await apiFrom(page.request);
  try {
    const { org } = readSeed();
    const { user } = await holder.get<{ user: { id: string; primaryEmail: string } }>(
      '/api/v1/session',
    );
    const pass = await createPass(admin, org.id, { mode: 'test', email: user.primaryEmail });
    const headers = { 'x-passbook-mode': 'test' };
    const path = `/api/v1/passes/${pass.id}/profile-policies`;
    const { expectedOwnerGeneration, expectedPolicyEpoch } = await admin.send(
      'GET',
      path,
      undefined,
      headers,
    );
    const personal = `/api/v1/me/profile/passes/${pass.id}`;
    const expectedUserId = user.id;
    await holder.send('POST', `${personal}/test-enrollment`, { expectedUserId, optIn: true });
    await holder.send('POST', `${personal}/beneficiaries`, {
      mode: 'test',
      beneficiarySlot: 'self',
      expectedUserId,
      ownerGeneration: expectedOwnerGeneration,
    });
    const recipient = uid('Test issuer');
    const policy = {
      ...sharingPolicyFixture,
      policyId: uid('policy'),
      familyId: uid('family'),
      recipientId: uid('recipient'),
      recipient,
    };
    await admin.send('POST', `/api/v1/templates/profile-policies?orgId=${org.id}`, policy, headers);
    await admin.send(
      'POST',
      path,
      {
        expectedOwnerGeneration,
        expectedPolicyEpoch,
        check: {
          policyId: policy.policyId,
          policyVersion: 1,
          askAt: 'when_added',
          required: false,
        },
      },
      { ...headers, 'Idempotency-Key': uid('attachment') },
    );
    const inbox = '/api/v1/me/profile/sharing';
    const { items } = await holder.get<{ items: { requestId: string; passId: string }[] }>(inbox);
    const item = items.find((entry) => entry.passId === pass.id);
    if (!item) throw new Error('Missing Test request');
    expect((await outsider.ctx.get(`${inbox}/${item.requestId}`)).status()).toBe(404);
    await page.goto('/account');
    await page.getByRole('button', { name: 'Show pass sharing' }).click();
    const row = page.getByRole('listitem').filter({ hasText: recipient });
    await expect(row).toContainText('Needs a decision');
    await row.getByRole('button', { name: 'Review' }).click();
    const details = page.getByRole('region', { name: 'Sharing details' });
    await expect(details).toContainText(recipient);
    await details.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(row).toContainText('Allowed');
    await row.getByRole('button', { name: 'Review' }).click();
    await details.getByRole('button', { name: 'Withdraw', exact: true }).click();
    await expect(row).toContainText('Withdrawn');
    await page.reload();
    await page.getByRole('button', { name: 'Show pass sharing' }).click();
    await expect(row).toContainText('Withdrawn');
    await expect(page.locator('main')).not.toContainText('Alex Sample');
  } finally {
    await outsider.dispose();
    await admin.dispose();
  }
});
