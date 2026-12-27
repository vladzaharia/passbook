import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import '../../../../lib/test-utils.tsx';
import { DesignerProvider } from '../context.tsx';
import { sampleDoc } from '../fixtures.ts';
import { initialState } from '../reducer.ts';
import { ProfileChecks } from './profile-checks.tsx';

const get = vi.fn().mockResolvedValue({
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
});
vi.mock('../host.tsx', () => ({
  useDesignerHost: () => ({ orgId: 'o', mode: 'test', kind: 'admin', api: { get } }),
  useHostKey: () => ['test'],
}));

it('adds an approved group as optional at addition and edits each setting', async () => {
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
  expect(await screen.findByText(/Preview: Arc requests/)).toBeInTheDocument();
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
