import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import * as files from '@/web/lib/save-file.ts';
import { sessionQuery } from '@/web/lib/session.ts';
import {
  type FetchHandler,
  json,
  membershipFixture,
  problem,
  sessionFixture,
} from '@/web/lib/test-utils.tsx';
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
    operator?: boolean;
    magicLink?: boolean;
    assignments?: FetchHandler;
    readOnly?: boolean;
    data?: unknown;
    denied?: boolean;
    refusal?: boolean;
  } = {},
) {
  setMode(options.mode ?? 'test');
  const pass = {
    id: 'p1',
    templateId: 't1',
    orgId: 'o1',
    mode: options.mode ?? 'test',
    status: 'active',
    removedAt: null,
  } as PassDetailDto;
  const sent = vi.fn();
  const user = userEvent.setup();
  const { queryClient, fetchMock } = renderTags(
    <StockCard pass={pass} readOnly={options.readOnly ?? false} zone="America/Los_Angeles" />,
    {
      '/api/v1/session': () =>
        json(sessionFixture('admin', options.magicLink ? 'magic_link' : 'oidc')),
      '/api/v1/nfc/record-catalogs/assignments': options.assignments ?? (() => json({ items: [] })),
      '/api/v1/orgs/memberships/me': () =>
        json({
          items: [
            membershipFixture(
              'o1',
              options.admin === false
                ? { capabilities: ['passes:operate'] }
                : options.operator === false
                  ? { capabilities: ['org:manage'] }
                  : {},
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
  const exportAssignment = async () =>
    user.click(await screen.findByRole('button', { name: 'Export assignment' }));
  return { user, open, choose, sent, exportAssignment, queryClient, fetchMock };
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

const assignment = {
  orgId: 'o1',
  passId: 'p1',
  templateId: 't1',
  bindingId: 'binding-1',
  assignmentId: 'assignment-1',
  assignmentGeneration: 3,
  credentialId: 'credential-1',
  ownerGeneration: 1,
  credentialGeneration: 2,
  hint: 'AB12',
};
const second = {
  ...assignment,
  hint: 'BEEF',
  bindingId: 'binding-2',
  assignmentId: 'assignment-2',
};

it('downloads only the card selected by hint, after an explicit scoped request', async () => {
  const save = vi.spyOn(files, 'saveBlob').mockImplementation(() => {});
  const request = vi.fn<FetchHandler>(() => json({ items: [assignment, second] }));
  const { user, choose, exportAssignment, queryClient, sent } = setup({ assignments: request });
  await screen.findByRole('button', { name: 'Export assignment' });
  expect(request).not.toHaveBeenCalled();
  await exportAssignment();
  const download = await screen.findByRole('button', { name: 'Download JSON' });
  expect(download).toBeDisabled();
  expect(request).toHaveBeenCalledOnce();
  const init = request.mock.calls[0]?.[1];
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({ orgId: 'o1', passId: 'p1' });
  await choose('Card hint', 'BEEF');
  expect(save).not.toHaveBeenCalled();
  expect(document.body).not.toHaveTextContent('binding-2');
  expect(JSON.stringify(queryClient.getQueriesData({}))).not.toContain('binding-2');
  await user.click(download);
  expect(save).toHaveBeenCalledOnce();
  const [blob, name] = save.mock.calls[0]!;
  expect(name).toBe('passbook-assignment-BEEF.json');
  expect(blob.type).toBe('application/json');
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  expect(JSON.parse(text)).toEqual(second);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(sent).not.toHaveBeenCalled();
});

it('disables ambiguous hints and clears the selection on close', async () => {
  const { user, choose, exportAssignment } = setup({
    assignments: () => json({ items: [assignment, { ...second, hint: 'AB12' }, second] }),
  });
  await exportAssignment();
  await user.click(await screen.findByRole('combobox', { name: 'Card hint' }));
  expect(screen.getByRole('option', { name: 'AB12 · Duplicate hint' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await user.click(screen.getByRole('option', { name: 'BEEF' }));
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await exportAssignment();
  expect(await screen.findByRole('button', { name: 'Download JSON' })).toBeDisabled();
  await choose('Card hint', 'BEEF');
});

it.each([{ operator: false }, { magicLink: true }])(
  'hides export without both grants and OIDC',
  async (options) => {
    setup(options);
    await screen.findByRole('button', { name: 'Issue card' });
    expect(screen.queryByRole('button', { name: 'Export assignment' })).toBeNull();
  },
);

it.each([
  ['No assignments', []],
  ['Assignments unavailable', [{ ...assignment, orgId: 'o2' }]],
  ['Assignments unavailable', [{ ...assignment, passId: 'p2' }]],
  ['Assignments unavailable', [{ ...assignment, templateId: 't2' }]],
  ['Assignments unavailable', [{ ...assignment, uid: 'private' }]],
] as const)('shows %s for empty or invalid responses', async (message, items) => {
  const { exportAssignment } = setup({ assignments: () => json({ items }) });
  await exportAssignment();
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Download JSON' })).toBeNull();
});

it('drops a late export after an account change', async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const { exportAssignment, queryClient } = setup({ assignments: () => pending });
  await exportAssignment();
  const session = sessionFixture('admin');
  if (!session.authenticated) throw new Error('Missing session');
  session.user.id = 'u2';
  act(() => queryClient.setQueryData(sessionQuery.queryKey, session));
  await act(async () => {
    finish(json({ items: [assignment] }));
    await pending;
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('AB12')).toBeNull();
});
