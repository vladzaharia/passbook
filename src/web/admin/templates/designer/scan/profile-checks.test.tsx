import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import '../../../../lib/test-utils.tsx';
import { formatFullIn } from '../../../../lib/format.ts';
import { localZone } from '../../../../lib/timezones.ts';
import { DesignerProvider } from '../context.tsx';
import { sampleDoc } from '../fixtures.ts';
import { initialState } from '../reducer.ts';
import { ProfileChecks } from './profile-checks.tsx';

const post = vi.fn();
let canApprove = false;
let mode = 'test';
const approved = {
  nextCursor: null,
  items: [
    {
      policyId: 'p',
      version: 1,
      familyId: 'f',
      recipientId: 'arc',
      audienceId: 'staff',
      audience: 'Staff',
      recipient: 'Arc',
      action: 'check_in',
      beneficiary: 'pass_beneficiary',
      assurance: 'self',
      use: 'once',
      channel: 'staff_view',
      durationSeconds: 3600,
      history: 'none',
      retention: 'Until visit',
      updates: 'reauthorize',
      alternative: 'Staff review',
      allowedAskAt: ['when_added', 'first_scan'],
      allowedRequired: [false, true],
      purpose: 'day_pass_eligibility',
      outputs: ['full_name'],
    },
  ],
};
const get = vi.fn();
beforeEach(() => {
  canApprove = false;
  mode = 'test';
  post.mockReset();
  get.mockReset().mockResolvedValue(approved);
});
vi.mock('../host.tsx', () => ({
  useDesignerHost: () => ({
    orgId: 'o',
    orgName: 'Arc',
    mode,
    kind: 'admin',
    canApproveProfilePolicies: canApprove,
    api: { get, post },
  }),
  useHostKey: () => ['test'],
}));

function setup() {
  const user = userEvent.setup();
  const doc = sampleDoc();
  const edit = vi.fn();
  const value = {
    doc,
    state: initialState(doc),
    edit,
    select: vi.fn(),
    focusTarget: vi.fn(),
    dispatch: vi.fn(),
    assetBase: '',
    readOnly: false,
    stamps: { count: 0, setCount: vi.fn() },
  };
  const mount = () => (
    <QueryClientProvider client={client}>
      <DesignerProvider value={value}>
        <ProfileChecks />
      </DesignerProvider>
    </QueryClientProvider>
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { rerender } = render(mount());
  return { user, doc, edit, client, rerender, mount };
}

it('adds an approved group as optional at addition and edits each setting', async () => {
  const { user, doc, edit, client, rerender, mount } = setup();
  await user.click(await screen.findByRole('combobox', { name: 'Add detail sharing' }));
  await user.click(await screen.findByRole('option', { name: 'Arc: day pass eligibility · v1' }));
  const check = { policyId: 'p', policyVersion: 1, required: false, askAt: 'when_added' };
  expect(edit).toHaveBeenCalledWith({ op: 'profile-checks', checks: [check] });
  const selected = await get.mock.results[0]?.value;
  get.mockResolvedValueOnce({
    items: [
      {
        ...selected.items[0],
        policyId: 'd',
        recipient: 'Desk',
        allowedRequired: [true],
        allowedAskAt: ['first_scan'],
      },
    ],
    nextCursor: null,
  });
  await client.invalidateQueries({ queryKey: ['profile-policies'] });
  await user.click(await screen.findByRole('combobox', { name: 'Add detail sharing' }));
  await user.click(await screen.findByRole('option', { name: 'Desk: day pass eligibility · v1' }));
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [{ policyId: 'd', policyVersion: 1, required: true, askAt: 'first_scan' }],
  });
  await client.invalidateQueries({ queryKey: ['profile-policies'] });
  doc.manifest.scan = { profileChecks: [check] };
  rerender(mount());
  expect(await screen.findByText('Full name')).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: 'Required' }));
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [{ ...check, required: true }],
  });
  await user.click(screen.getByRole('radio', { name: 'First scan' }));
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [{ ...check, askAt: 'first_scan' }],
  });
  doc.manifest.scan = { profileChecks: [{ ...check, required: true }] };
  rerender(mount());
  await user.click(screen.getByRole('radio', { name: 'First scan' }));
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [{ ...check, required: true, askAt: 'first_scan' }],
  });
});

it('waits for the pinned version before offering another channel', async () => {
  const staff = approved.items[0];
  get.mockResolvedValueOnce({
    items: [{ ...staff, policyId: 'another' }],
    nextCursor: '1:another',
  });
  get.mockResolvedValueOnce(approved);
  const { user, doc, rerender, mount } = setup();
  doc.manifest.scan = {
    profileChecks: [{ policyId: 'p', policyVersion: 1, required: true, askAt: 'when_added' }],
  };
  rerender(mount());
  const more = await screen.findByRole('button', { name: 'More policies' });
  expect(screen.queryByRole('combobox', { name: 'Add detail sharing' })).toBeNull();
  await user.click(more);
  expect(await screen.findByText('Full name')).toBeVisible();
  expect(screen.queryByRole('combobox', { name: 'Add detail sharing' })).toBeNull();
});

it('shows the card-only limit and deadline separately from desk skip', async () => {
  const notAfter = Date.UTC(2030, 0, 1);
  get.mockResolvedValue({
    items: [{ ...approved.items[0], cardOnly: { maxDurationSeconds: 120, notAfter } }],
    nextCursor: null,
  });
  const { doc, rerender, mount } = setup();
  doc.manifest.scan = {
    profileChecks: [{ policyId: 'p', policyVersion: 1, required: true, askAt: 'when_added' }],
  };
  rerender(mount());
  const card = await screen.findByText('Card-only check');
  expect(card.nextElementSibling).toHaveTextContent(
    `Up to 2 minutes · Ends ${formatFullIn(notAfter, localZone())}`,
  );
  expect(screen.getByText('Desk skip').nextElementSibling).toHaveTextContent('Not allowed');
});

it('approves a first Test policy, selects it and explicitly adopts a later version', async () => {
  canApprove = true;
  const rows: unknown[] = [];
  get.mockImplementation(async () => ({ items: [...rows], nextCursor: null }));
  post.mockImplementation(async (_path, _schema, body) => {
    rows.push(body);
    return body;
  });
  const { user, edit, doc, rerender, mount } = setup();
  await user.click(await screen.findByRole('button', { name: 'New policy' }));
  await user.click(screen.getByRole('checkbox', { name: 'Full name' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Alternative for a required check' }),
    'See the desk',
  );
  await user.type(screen.getByRole('textbox', { name: 'Retention' }), 'Until checkout');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  await user.click(await screen.findByRole('combobox', { name: 'Add detail sharing' }));
  await user.click(await screen.findByRole('option', { name: 'Arc: day pass eligibility · v1' }));
  const check = {
    policyId: expect.any(String),
    policyVersion: 1,
    required: false,
    askAt: 'when_added',
  };
  expect(edit).toHaveBeenCalledWith({ op: 'profile-checks', checks: [check] });
  const selected = edit.mock.calls[0]?.[0].checks[0];
  doc.manifest.scan = { profileChecks: [selected] };
  rerender(mount());
  await user.click(await screen.findByRole('button', { name: 'Revise policy' }));
  await user.click(screen.getByRole('checkbox', { name: 'City' }));
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  const use = await screen.findByRole('button', { name: 'Use version 2' });
  expect(edit).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenLastCalledWith(
    '/api/v1/templates/profile-policies',
    expect.anything(),
    expect.objectContaining({
      policyId: selected.policyId,
      version: 2,
      outputs: ['full_name', 'city'],
    }),
    expect.objectContaining({ query: { orgId: 'o' } }),
  );
  await user.click(use);
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [{ ...selected, policyVersion: 2 }],
  });
});

it('keeps policy approval separate from selection and off in Live mode', async () => {
  const { mount, rerender } = setup();
  await screen.findByRole('combobox', { name: 'Add detail sharing' });
  expect(screen.queryByRole('button', { name: 'New policy' })).toBeNull();
  canApprove = true;
  mode = 'live';
  rerender(mount());
  expect(screen.queryByRole('region', { name: 'Detail sharing' })).toBeNull();
  expect(post).not.toHaveBeenCalled();
});

it('limits a receipt to voluntary endpoint delivery', async () => {
  canApprove = true;
  get.mockResolvedValue({ items: [], nextCursor: null });
  post.mockImplementation(async (_path, _schema, body) => body);
  const { user } = setup();
  await user.click(await screen.findByRole('button', { name: 'New policy' }));
  await user.click(screen.getByRole('radio', { name: 'Visit receipt' }));
  expect(screen.queryByRole('checkbox', { name: 'Photo' })).toBeNull();
  await user.type(screen.getByRole('textbox', { name: 'Retention' }), 'One receipt');
  await user.click(screen.getByRole('button', { name: 'Approve policy' }));
  expect(post).toHaveBeenCalledWith(
    '/api/v1/templates/profile-policies',
    expect.anything(),
    expect.objectContaining({
      purpose: 'visit_receipt',
      allowedRequired: [false],
      outputs: ['email'],
      assurance: 'endpoint',
      use: 'once',
      channel: 'email_delivery',
    }),
    expect.objectContaining({ query: { orgId: 'o' } }),
  );
});

it('keeps one eligible staff group and an independent optional receipt', async () => {
  const staff = approved.items[0];
  if (!staff) throw new Error('Missing approved fixture');
  const receipt = {
    ...staff,
    policyId: 'receipt',
    recipient: 'Arc email',
    purpose: 'visit_receipt',
    assurance: 'endpoint',
    channel: 'email_delivery',
    allowedRequired: [false],
    outputs: ['email'],
  };
  const history = {
    ...staff,
    policyId: 'history',
    recipient: 'Photos',
    use: 'ongoing',
    outputs: ['portrait'],
    history: 'permitted_portraits',
    updates: 'follow_updates',
  };
  get.mockResolvedValue({
    items: [
      staff,
      history,
      receipt,
      { ...staff, policyId: 'unsupported', recipient: 'Unverified', assurance: 'verified' },
    ],
    nextCursor: null,
  });
  const { doc, user, mount, rerender, edit } = setup();
  await user.click(await screen.findByRole('combobox', { name: 'Add detail sharing' }));
  expect(screen.queryByRole('option', { name: /Unverified/ })).not.toBeInTheDocument();
  await user.click(
    await screen.findByRole('option', { name: 'Photos: day pass eligibility · v1' }),
  );
  const checks = [{ policyId: 'history', policyVersion: 1, required: true, askAt: 'when_added' }];
  expect(edit).toHaveBeenLastCalledWith({ op: 'profile-checks', checks });
  doc.manifest.scan = { profileChecks: checks };
  rerender(mount());
  expect(screen.getByRole('radio', { name: 'Optional' })).toBeDisabled();
  await user.click(screen.getByRole('combobox', { name: 'Add detail sharing' }));
  expect(
    screen.queryByRole('option', { name: 'Arc: day pass eligibility · v1' }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: 'Arc email: visit receipt · v1' }));
  expect(edit).toHaveBeenLastCalledWith({
    op: 'profile-checks',
    checks: [
      ...checks,
      { policyId: 'receipt', policyVersion: 1, required: false, askAt: 'when_added' },
    ],
  });
});
