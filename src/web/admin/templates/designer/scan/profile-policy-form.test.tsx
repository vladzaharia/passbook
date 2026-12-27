import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ProfileSharingPolicy } from '@/shared/contracts/profile-sharing.ts';
import '../../../../lib/test-utils.tsx';
import { canRevise, PolicyForm } from './profile-policy-form.tsx';

const post = vi.fn();
vi.mock('../host.tsx', () => ({ useDesignerHost: () => ({ orgName: 'Arc', api: { post } }) }));

beforeEach(() => post.mockReset().mockImplementation(async (_path, _schema, body) => body));
function setup(policy?: ProfileSharingPolicy) {
  render(
    <PolicyForm
      policy={policy}
      orgId="org"
      options={[]}
      select={vi.fn()}
      close={vi.fn()}
      reload={async () => {}}
    />,
  );
  return userEvent.setup();
}
async function basics(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Alternative for a required check'), 'Desk');
  await user.type(screen.getByLabelText('Retention'), 'Until visit');
}

it('authors exact age with civil date policy and address, excluding city', async () => {
  const user = setup();
  await user.click(screen.getByRole('checkbox', { name: 'Exact age' }));
  await user.click(screen.getByRole('checkbox', { name: 'Address' }));
  expect(screen.getByRole('checkbox', { name: 'City' })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Minimum age' })).toBeDisabled();
  await basics(user);
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0]?.[2]).toMatchObject({
    outputs: ['age', 'address'],
    datePolicy: { ruleId: 'civil', timeZone: 'America/Los_Angeles' },
  });
  expect(post.mock.calls[0]?.[2]).not.toHaveProperty('deskSkip');
  expect(post.mock.calls[0]?.[2]).not.toHaveProperty('cardOnly');
});

it('requires a separate justified date of birth request', async () => {
  const user = setup();
  await user.click(screen.getByRole('checkbox', { name: 'Date of birth' }));
  expect(screen.getByRole('checkbox', { name: 'Full name' })).toBeDisabled();
  await basics(user);
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  expect(post).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText('Date of birth necessity'), 'Required by law');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0]?.[2]).toMatchObject({
    outputs: ['birth_date'],
    necessity: 'Required by law',
  });
  expect(post.mock.calls[0]?.[2]).not.toHaveProperty('datePolicy');
});

it('requires explicit bounds for card checks and desk skips and preserves them when revising', async () => {
  const user = setup();
  expect(screen.getByRole('checkbox', { name: 'Allow card-only check' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: 'Full name' }));
  await user.click(screen.getByRole('checkbox', { name: 'Allow card-only check' }));
  await user.click(screen.getByRole('checkbox', { name: 'Allow desk skip' }));
  expect(screen.getByRole('checkbox', { name: 'Address' })).toBeDisabled();
  await basics(user);
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  expect(post).not.toHaveBeenCalled();
  await user.type(screen.getByLabelText('Allow card-only check deadline'), '2099-12-31T12:00');
  await user.type(screen.getByLabelText('Allow desk skip deadline'), '2099-12-31T13:00');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  const saved = post.mock.calls[0]?.[2] as ProfileSharingPolicy;
  expect(saved.cardOnly).toMatchObject({
    maxDurationSeconds: 300,
    notAfter: new Date('2099-12-31T12:00').getTime(),
  });
  expect(saved.deskSkip).toMatchObject({
    allowed: true,
    maxDurationSeconds: 300,
    notAfter: new Date('2099-12-31T13:00').getTime(),
  });
  expect(canRevise(saved)).toBe(true);
});

it('keeps the receipt independent and optional', async () => {
  const user = setup();
  await user.click(screen.getByRole('radio', { name: 'Visit receipt' }));
  expect(screen.queryByRole('checkbox', { name: 'Allow desk skip' })).toBeNull();
  await user.type(screen.getByLabelText('Retention'), 'One receipt');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0]?.[2]).toMatchObject({
    outputs: ['email'],
    allowedRequired: [false],
    channel: 'email_delivery',
  });
});

it('revises existing exception bounds without changing their millisecond deadline', async () => {
  const deadline = new Date('2099-12-31T12:00:00').getTime() + 123;
  const policy: ProfileSharingPolicy = {
    policyId: 'policy',
    version: 1,
    familyId: 'family',
    recipientId: 'org',
    recipient: 'Arc',
    purpose: 'day_pass_eligibility',
    action: 'check_in',
    beneficiary: 'pass_beneficiary',
    audienceId: 'staff',
    audience: 'Staff',
    use: 'once',
    channel: 'staff_view',
    assurance: 'self',
    allowedRequired: [true],
    allowedAskAt: ['first_scan'],
    outputs: ['city'],
    durationSeconds: 3600,
    history: 'none',
    retention: 'Until visit',
    updates: 'reauthorize',
    alternative: 'Desk',
    cardOnly: { maxDurationSeconds: 120, notAfter: deadline },
    deskSkip: { allowed: true, maxDurationSeconds: 60, notAfter: deadline },
  };
  expect(canRevise(policy)).toBe(true);
  const user = setup(policy);
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0]?.[2]).toMatchObject({
    version: 2,
    cardOnly: policy.cardOnly,
    deskSkip: policy.deskSkip,
    allowedAskAt: ['first_scan'],
  });
});

it('rejects a past exception deadline', async () => {
  const user = setup();
  await user.click(screen.getByRole('checkbox', { name: 'Full name' }));
  await user.click(screen.getByRole('checkbox', { name: 'Allow desk skip' }));
  await basics(user);
  await user.type(screen.getByLabelText('Allow desk skip deadline'), '2000-01-01T12:00');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose a future deadline.');
  expect(post).not.toHaveBeenCalled();
  await user.clear(screen.getByLabelText('Allow desk skip deadline'));
  await user.type(screen.getByLabelText('Allow desk skip deadline'), '2099-01-01T12:00');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await waitFor(() => expect(post).toHaveBeenCalled());
});
