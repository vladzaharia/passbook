import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../lib/session.ts';
import { sessionFixture } from '../lib/test-utils.tsx';
import { resetPageShell } from '../scan/platform/page-shell.ts';
import { BeneficiaryClaim } from './beneficiary-claim.tsx';
import { HolderCardsPanel } from './holder-cards.tsx';

const reply = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
afterEach(() => {
  resetPageShell();
  vi.unstubAllGlobals();
});
function mount() {
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('missing session');
  session.amr = 'oidc';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  client.setQueryData(sessionQuery.queryKey, session);
  const onClaim = vi.fn();
  const userId = session.user.id;
  const view = render(
    <QueryClientProvider client={client}>
      <HolderCardsPanel passId="pass" userId={userId} onClaim={onClaim} canAdd />
      <BeneficiaryClaim userId={userId} />
    </QueryClientProvider>,
  );
  return { userId, onClaim, ...view };
}
const card = {
  assignmentId: 'assignment',
  bindingId: 'binding',
  generation: 1,
  tagId: 'tag',
  label: null,
  hint: '4821',
  profile: 'basic',
  assignedAt: 1800000000000,
  preferred: false,
};
const view = {
  ownerGeneration: 6,
  preferenceRevision: 0,
  beneficiary: true,
  canClaim: false,
  canInvite: true,
  cards: [card],
};
it('makes a preference for the exact card and uses a distinct handoff for replacement', async () => {
  let listed = view;
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const input = JSON.parse(String(init.body));
        writes.push(input);
        listed =
          input.operation === 'primary'
            ? { ...view, preferenceRevision: 1, cards: [{ ...card, preferred: true }] }
            : {
                ...view,
                preferenceRevision: 2,
                cards: [{ ...card, assignmentId: 'new', hint: '9054' }],
              };
        return reply({ ok: true });
      }
      return reply(listed);
    }),
  );
  const user = userEvent.setup();
  const { userId } = mount();
  await user.click(await screen.findByRole('button', { name: 'Manage card 4821' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Make primary' }));
  await user.click(await screen.findByRole('button', { name: 'Make primary' }));
  await screen.findByText(/Primary ·/);
  expect(writes[0]).toEqual({
    expectedUserId: userId,
    operation: 'primary',
    assignmentId: 'assignment',
    bindingId: 'binding',
    generation: 1,
    preferenceRevision: 0,
  });
  await user.click(screen.getByRole('button', { name: 'Manage card 4821' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Replace card' }));
  await user.type(
    await screen.findByRole('textbox', { name: 'Card handoff code' }),
    'A'.repeat(43),
  );
  await user.click(screen.getByRole('button', { name: 'Replace card' }));
  await screen.findByRole('button', { name: 'Manage card 9054' });
  expect(screen.queryByText(/4821/)).toBeNull();
  expect(screen.queryByText(/Primary ·/)).toBeNull();
  expect(writes[1]).toMatchObject({
    expectedUserId: userId,
    operation: 'replace',
    preferenceRevision: 1,
    handoff: 'A'.repeat(43),
  });
});
it('claims a beneficiary slot only after opt-in and reloads Sharing', async () => {
  const writes: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        writes.push(String(url).split('/').pop() ?? '');
        if (String(url).endsWith('/beneficiaries'))
          return reply({
            passId: 'pass',
            ownerGeneration: 6,
            relationshipId: 'r',
            relationshipGeneration: 1,
            beneficiarySlot: 'self',
            mode: 'test',
          });
        return reply({ ok: true });
      }
      return reply({
        ...view,
        beneficiary: writes.length > 0,
        canClaim: writes.length === 0,
        cards: [],
      });
    }),
  );
  const user = userEvent.setup();
  const { onClaim } = mount();
  await user.click(await screen.findByRole('button', { name: 'Claim for myself' }));
  expect(writes).toEqual([]);
  await user.click(await screen.findByRole('button', { name: 'Enable Test profile and claim' }));
  await screen.findByRole('link', { name: 'Sharing' });
  expect(writes).toEqual(['test-enrollment', 'beneficiaries']);
  expect(onClaim).toHaveBeenCalledOnce();
});
it('shows a separate review before an invited guest can use a code', async () => {
  const writes: string[] = [];
  const sharing: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).includes('/profile/sharing')) {
        sharing.push(new URL(String(url), 'https://wallet.test').searchParams.get('passId') ?? '');
        return reply({ items: [], nextCursor: null });
      }
      if (init?.method !== 'POST') return reply(view);
      writes.push(String(url).split('/').pop() ?? '');
      const seat = { mode: 'test', passId: 'pass', ownerGeneration: 6, beneficiarySlot: 'seat-2' };
      const conditions = [
        {
          recipient: 'Arc',
          audience: 'Desk',
          fields: ['Photo'],
          askAt: 'when_added',
          alternative: 'Show ID',
        },
      ];
      if (String(url).endsWith('/seat-preview')) return reply({ ...seat, conditions });
      if (String(url).endsWith('/beneficiaries'))
        return reply({ ...seat, relationshipId: 'r', relationshipGeneration: 1 });
      return reply({ ok: true });
    }),
  );
  const user = userEvent.setup();
  mount();
  await user.click(screen.getByRole('button', { name: 'Claim a seat' }));
  await user.type(await screen.findByRole('textbox', { name: 'Invitation code' }), 'A'.repeat(43));
  await user.click(screen.getByRole('button', { name: 'Review invitation' }));
  await screen.findByText('seat-2');
  expect(screen.getByText(/Required for check-in.*Photo.*Show ID/)).toBeVisible();
  expect(writes).toEqual(['seat-preview']);
  await user.click(screen.getByRole('button', { name: 'Enable Test profile and claim' }));
  await waitFor(() => expect(screen.queryByText('seat-2')).toBeNull());
  expect(writes).toEqual(['seat-preview', 'test-enrollment', 'beneficiaries']);
  await waitFor(() => expect(sharing).toEqual(['pass']));
});

it('only opens a private invited card list on request', async () => {
  const paths: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const path = String(url);
      paths.push(path);
      if (path.endsWith('/beneficiary-cards'))
        return reply([{ passId: 'guest-pass', name: 'Guest ticket', organization: 'Arc' }]);
      return reply({ ...view, canInvite: false });
    }),
  );
  const user = userEvent.setup();
  mount();
  await screen.findByRole('button', { name: 'Manage card 4821' });
  expect(paths.some((path) => path.endsWith('/beneficiary-cards'))).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Guest cards' }));
  await user.click(await screen.findByRole('button', { name: 'Guest ticket · Arc' }));
  await waitFor(() => expect(paths.some((path) => path.endsWith('/guest-pass/cards'))).toBe(true));
  expect(paths.some((path) => path.includes('/api/v1/me/passes/guest-pass'))).toBe(false);
});

it('claims a prepared private handoff only after an explicit signed-intent tap', async () => {
  const sent: Record<string, unknown>[] = [];
  const bridge = {
    postMessage: (message: string) => sent.push(JSON.parse(message)),
    onmessage: null as ((event: { data: string }) => void) | null,
  };
  vi.stubGlobal('PassBookNative', bridge);
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        writes.push(JSON.parse(String(init.body)));
        return reply({ assignmentId: 'assigned', bindingId: 'binding', generation: 1 });
      }
      return reply(
        writes.length
          ? { ...view, sharedCard: { bindingId: 'local', linkedAt: card.assignedAt, usable: true } }
          : view,
      );
    }),
  );
  const { userId } = mount();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Add card' }));
  expect(screen.queryByRole('button', { name: 'Shared TrueTag' })).toBeNull();
  const emit = (value: object) =>
    bridge.onmessage?.({ data: JSON.stringify({ version: 2, ...value }) });
  emit({ event: 'ready', features: ['sharedSunCapture'] });
  await user.click(await screen.findByRole('button', { name: 'Shared TrueTag' }));
  const intent = {
    idempotencyKey: '01900000-0000-7000-8000-000000000001',
    actionId: 'handover',
    signature: 'A'.repeat(43),
    expiresAt: Date.now() + 60_000,
  };
  const packet = { handoff: intent.signature, intent };
  await user.click(screen.getByLabelText('Private handoff'));
  await user.paste(JSON.stringify(packet));
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Tap and claim' }));
  const capture = sent.find((frame) => frame.op === 'sharedSunCapture');
  expect(capture).toMatchObject({ intent });
  expect(writes).toHaveLength(0);
  const sealed = {
    version: 1,
    readerId: 'managed',
    readerGeneration: 1,
    ephemeral: `B${'A'.repeat(86)}`,
    iv: 'A'.repeat(16),
    ciphertext: 'A'.repeat(24),
    signature: 'A'.repeat(86),
  };
  emit({ event: 'sharedSunCapture', id: capture?.id, sealed });
  await waitFor(() =>
    expect(writes).toEqual([
      { expectedUserId: userId, handoff: packet.handoff, sharedProof: { intent, sealed } },
    ]),
  );
  await screen.findByRole('button', { name: 'Manage shared TrueTag' });
  expect(sent.filter((frame) => frame.op === 'sharedSunCapture')).toHaveLength(1);
  expect(sent.some((frame) => frame.op === 'tagRead')).toBe(false);
});
it.each([
  ['Report lost', 'shared_lost', 'This stops the card for every linked pass.'],
  ['Unlink from this pass', 'shared_unlink', 'Other passes on this card will keep working.'],
])(
  'confirms %s with the exact scope and updates the correct row',
  async (label, operation, scope) => {
    const user = userEvent.setup();
    const writes: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          writes.push(JSON.parse(String(init.body)));
          return reply({ ok: true });
        }
        return reply(
          writes.length
            ? view
            : {
                ...view,
                sharedCard: { bindingId: 'local', linkedAt: card.assignedAt, usable: false },
              },
        );
      }),
    );
    const { userId } = mount();
    const manage = () => screen.findByRole('button', { name: 'Manage shared TrueTag' });
    await user.click(await manage());
    await user.click(await screen.findByRole('menuitem', { name: label }));
    await screen.findByText(scope);
    expect(writes).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: label }));
    await waitFor(() =>
      expect(writes).toEqual([{ operation, expectedUserId: userId, bindingId: 'local' }]),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Manage shared TrueTag' })).toBeNull(),
    );
    await screen.findByRole('button', { name: 'Manage card 4821' });
  },
);
