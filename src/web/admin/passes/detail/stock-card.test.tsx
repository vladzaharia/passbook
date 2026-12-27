import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { StockCard } from './stock-card.tsx';

vi.mock('@/web/lib/org-filter.tsx', async (original) => {
  const scope = await original<typeof import('@/web/lib/org-filter.tsx')>();
  const { useMemberships } = await import('@/web/lib/session.ts');
  return { ...scope, useOrgScope: () => ({ membership: useMemberships().data?.items[0] }) };
});

afterEach(() => {
  resetModeForTests();
  vi.restoreAllMocks();
});
const stock = {
  cards: [
    { carrierId: 'a', profile: 'basic', hint: '4821', label: null, expectedGeneration: 1 },
    { carrierId: 'b', profile: 'sun', hint: '9054', label: null, expectedGeneration: 2 },
  ],
  beneficiaries: [{ slot: 'self', relationshipId: 'r1' }],
  anonymous: false,
  nextCursor: null,
};
const root = '/api/v1/nfc/orgs/o1/carriers';
function setup(
  options: {
    mode?: 'test' | 'live';
    admin?: boolean;
    readOnly?: boolean;
    data?: unknown;
    denied?: boolean;
    refusal?: boolean;
  } = {},
) {
  setMode(options.mode ?? 'test');
  const pass = {
    id: 'p1',
    orgId: 'o1',
    mode: options.mode ?? 'test',
    status: 'active',
    removedAt: null,
  } as PassDetailDto;
  const sent = vi.fn();
  const user = userEvent.setup();
  renderTags(
    <StockCard pass={pass} readOnly={options.readOnly ?? false} zone="America/Los_Angeles" />,
    {
      '/api/v1/orgs/memberships/me': () =>
        json({
          items: [
            membershipFixture(
              'o1',
              options.admin === false ? { capabilities: ['passes:operate'] } : {},
            ),
          ],
          nextCursor: null,
        }),
      [`${root}/stock/p1`]: (url) =>
        url.searchParams.has('cursor')
          ? json({ ...stock, cards: [{ ...stock.cards[0], carrierId: 'third', hint: 'CAB0' }] })
          : options.denied
            ? problem(403, 'FORBIDDEN', 'No access')
            : json(options.data ?? stock),
      [`${root}/handoffs`]: (_url, init) => {
        sent(JSON.parse(String(init?.body)));
        if (options.refusal) return problem(409, 'CARRIER_CHANGED', 'Card changed');
        return json({ handoff: 'A'.repeat(43), expiresAt: Date.now() + 60000 });
      },
      [`${root}/issues`]: (_url, init) => {
        sent(JSON.parse(String(init?.body)));
        return json({ assignmentId: 'a1', bindingId: 'b1', generation: 3 });
      },
    },
  );
  const open = async () => user.click(await screen.findByRole('button', { name: 'Issue card' }));
  const choose = async (label: string, option: string) => {
    await user.click(await screen.findByRole('combobox', { name: label }));
    await user.click(await screen.findByRole('option', { name: option }));
  };
  return { user, open, choose, sent };
}

it('creates one scoped handoff for a selected beneficiary and clears the code when dismissed', async () => {
  const { user, open, choose, sent } = setup();
  await open();
  await choose('Prepared card', 'Basic · •• 4821');
  expect(screen.getByRole('button', { name: 'Create handoff' })).toBeDisabled();
  await choose('Beneficiary', 'Pass holder');
  await user.click(screen.getByRole('button', { name: 'Create handoff' }));
  expect(await screen.findByText('A'.repeat(43))).toBeInTheDocument();
  expect(sent).toHaveBeenCalledExactlyOnceWith({
    carrierId: 'a',
    expectedGeneration: 1,
    passId: 'p1',
    relationshipId: 'r1',
  });
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByText('A'.repeat(43))).toBeNull();
});

it.each(['Bearer', 'Loan'])(
  'requires expiry and explicitly issues a %s card for an unassigned pass',
  async (kind) => {
    const { user, open, choose, sent } = setup({
      data: { ...stock, anonymous: true, beneficiaries: [] },
    });
    await open();
    await choose('Prepared card', 'TrueTag · •• 9054');
    await choose('Assignment', kind);
    const submit = screen.getAllByRole('button', { name: 'Issue card' }).at(-1)!;
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Expires'), { target: { value: '2090-01-01T10:00' } });
    await user.click(submit);
    expect(await screen.findByText('Card issued')).toBeInTheDocument();
    expect(sent).toHaveBeenCalledExactlyOnceWith({
      carrierId: 'b',
      expectedGeneration: 2,
      passId: 'p1',
      kind: kind.toLowerCase(),
      expiresAt: Date.parse('2090-01-01T18:00:00Z'),
    });
  },
);

it('closes a pending choice on a mode switch', async () => {
  const { open, sent } = setup();
  await open();
  await screen.findByRole('combobox', { name: 'Prepared card' });
  act(() => setMode('live'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

it.each([
  ['No prepared cards', { data: { ...stock, cards: [] } }],
  ['No linked beneficiary', { data: { ...stock, beneficiaries: [] } }],
  ['Cards unavailable', { denied: true }],
] as const)('shows %s without letting the user submit', async (label, options) => {
  const { open, sent } = setup(options);
  await open();
  expect(await screen.findByText(label)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Create handoff' })).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});
it.each([{ mode: 'live' as const }, { admin: false }, { readOnly: true }])(
  'hides issue controls outside the eligible scope',
  async (options) => {
    setup(options);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Issue card' })).toBeNull());
  },
);

it('clears the prior selection when moving between pages', async () => {
  const { open, user, choose, sent } = setup({ data: { ...stock, nextCursor: 'b' } });
  await open();
  await choose('Prepared card', 'Basic · •• 4821');
  await user.click(screen.getByRole('button', { name: 'Next cards' }));
  await choose('Prepared card', 'Basic · •• CAB0');
  await user.click(screen.getByRole('button', { name: 'Previous cards' }));
  expect(await screen.findByRole('button', { name: 'Create handoff' })).toBeDisabled();
  expect(sent).not.toHaveBeenCalled();
});

it('does not retry a refused handoff or reveal an earlier code', async () => {
  const { open, user, choose, sent } = setup({ refusal: true });
  await open();
  await choose('Prepared card', 'Basic · •• 4821');
  await choose('Beneficiary', 'Pass holder');
  await user.click(screen.getByRole('button', { name: 'Create handoff' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Card unavailable');
  expect(screen.queryByRole('button', { name: 'Create handoff' })).toBeNull();
  expect(sent).toHaveBeenCalledOnce();
});
