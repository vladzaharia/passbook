import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { ProfileAttachment } from './profile-attachment.tsx';

vi.mock('@/web/lib/org-filter.tsx', async (original) => {
  const scope = await original<typeof import('@/web/lib/org-filter.tsx')>();
  const { useMemberships } = await import('@/web/lib/session.ts');
  return { ...scope, useOrgScope: () => ({ membership: useMemberships().data?.items[0] }) };
});

afterEach(() => {
  resetModeForTests();
  vi.restoreAllMocks();
});

const policy = {
  policyId: 'policy',
  version: 1,
  familyId: 'family',
  recipientId: 'recipient',
  recipient: 'Day Club',
  audienceId: 'staff',
  audience: 'Front desk',
  action: 'check_in',
  beneficiary: 'pass_beneficiary',
  assurance: 'self',
  use: 'once',
  channel: 'staff_view',
  durationSeconds: 3600,
  history: 'none',
  retention: 'Until visit',
  updates: 'reauthorize',
  allowedAskAt: ['when_added', 'first_scan'],
  allowedRequired: [false],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
};
const path = '/api/v1/passes/p1/profile-policies';
function setup(
  options: {
    mode?: 'live' | 'test';
    capabilities?: OrgCapability[];
    expired?: boolean;
    conflict?: boolean;
    fail?: boolean;
  } = {},
) {
  const mode = options.mode ?? 'test';
  setMode(mode);
  const pass = {
    id: 'p1',
    orgId: 'o1',
    mode,
    status: 'active',
    removedAt: options.expired ? 1 : null,
  } as PassDetailDto;
  const sent = vi.fn();
  const read = vi.fn();
  let owner = 2;
  const user = userEvent.setup();
  renderTags(<ProfileAttachment pass={pass} />, {
    '/api/v1/orgs/memberships/me': () =>
      json({
        items: [
          membershipFixture(
            'o1',
            options.capabilities ? { capabilities: options.capabilities } : {},
          ),
        ],
        nextCursor: null,
      }),
    [path]: (_url, init) => {
      if (init?.method !== 'POST') {
        read();
        return json({
          expectedPolicyEpoch: 4,
          expectedOwnerGeneration: owner,
          policies: [
            { policyId: 'required', policyVersion: 1, askAt: 'when_added', required: true },
          ],
        });
      }
      sent(JSON.parse(String(init.body)), new Headers(init.headers).get('idempotency-key'));
      if (options.conflict) {
        owner++;
        return problem(409, 'PASS_CONFLICT', 'Pass changed');
      }
      if (options.fail) return problem(503, 'TEMPORARY', 'Retry');
      return json({ id: 'pin' });
    },
    '/api/v1/templates/profile-policies': (url) => {
      expect(url.searchParams.get('orgId')).toBe('o1');
      return json({
        items: [
          {
            ...policy,
            policyId: 'required',
            allowedRequired: [true],
            alternative: 'Desk',
            cardOnly: { maxDurationSeconds: 300, notAfter: Date.UTC(2030, 0, 1) },
            deskSkip: { allowed: true, maxDurationSeconds: 900, notAfter: Date.UTC(2030, 0, 2) },
          },
          { ...policy, policyId: 'other-staff', familyId: 'other-family' },
          {
            ...policy,
            policyId: 'unsupported',
            purpose: 'visit_receipt',
            channel: 'email_delivery',
            outputs: ['email'],
          },
          {
            ...policy,
            version: 1,
            purpose: 'visit_receipt',
            channel: 'email_delivery',
            assurance: 'endpoint',
            outputs: ['email'],
          },
          {
            ...policy,
            version: 2,
            purpose: 'visit_receipt',
            channel: 'email_delivery',
            assurance: 'endpoint',
            outputs: ['email'],
          },
        ],
        nextCursor: null,
      });
    },
  });
  const open = async () =>
    user.click(await screen.findByRole('button', { name: 'Review policies' }));
  const choose = async () => {
    await user.click(await screen.findByRole('combobox', { name: 'Optional policy' }));
    await user.click(await screen.findByRole('option', { name: 'Day Club · Visit receipt · v2' }));
  };
  const save = async () => user.click(screen.getByRole('button', { name: 'Add optional request' }));
  return { user, open, choose, save, sent, read };
}

it('reviews the latest optional terms and pins only the chosen timing and current generation', async () => {
  const { user, open, choose, save, sent, read } = setup();
  await open();
  expect(await screen.findByText('Required · When added')).toBeVisible();
  expect((await screen.findByText('Card-only check')).nextElementSibling).toHaveTextContent(
    'Up to 5 minutes',
  );
  expect(screen.getByText('Desk skip').nextElementSibling).toHaveTextContent('Up to 15 minutes');
  await choose();
  expect(screen.getByText('Email')).toBeVisible();
  expect(screen.getByText('Front desk')).toBeVisible();
  await user.click(screen.getByRole('radio', { name: 'First scan' }));
  await save();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(sent).toHaveBeenCalledWith(
    {
      expectedPolicyEpoch: 4,
      expectedOwnerGeneration: 2,
      check: { policyId: 'policy', policyVersion: 2, required: false, askAt: 'first_scan' },
    },
    expect.any(String),
  );
  expect(read).toHaveBeenCalledOnce();
});

it('excludes occupied channels and unsupported terms from the optional selector', async () => {
  const { user, open } = setup();
  await open();
  await user.click(await screen.findByRole('combobox', { name: 'Optional policy' }));
  expect(screen.getAllByRole('option')).toHaveLength(1);
  expect(screen.getByRole('option')).toHaveTextContent('v2');
});

it('clears a stale selection after a transfer', async () => {
  const { open, choose, save, sent } = setup({ conflict: true });
  await open();
  await choose();
  await save();
  expect(await screen.findByRole('alert')).toBeVisible();
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'Add optional request' })).toBeNull(),
  );
  expect(sent).toHaveBeenCalledOnce();
});

it('uses the same key for an unchanged retry', async () => {
  const { open, choose, save, sent } = setup({ fail: true });
  await open();
  await choose();
  await save();
  await screen.findByRole('alert');
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Add optional request' })).toBeEnabled(),
  );
  await save();
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(2));
  expect(sent.mock.calls[1]).toEqual(sent.mock.calls[0]);
});

it.each([
  { mode: 'live' as const },
  { expired: true },
  { capabilities: ['passes:operate'] as OrgCapability[] },
])('hides unavailable controls %o', async (options) => {
  const { read } = setup(options);
  expect(screen.queryByRole('button', { name: 'Review policies' })).toBeNull();
  expect(read).not.toHaveBeenCalled();
});
