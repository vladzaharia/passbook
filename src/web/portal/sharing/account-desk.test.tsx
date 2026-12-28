import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { captureSharingFragment, takeSharingCode } from '../../lib/sharing-code.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import { AccountSharing } from './account-sharing.tsx';

const code = 'A'.repeat(43);
const policy = {
  policyId: 'policy',
  version: 1,
  familyId: 'family',
  recipientId: 'recipient',
  recipient: 'Arc',
  audienceId: 'staff',
  audience: 'Staff',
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
  allowedRequired: [true, false],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
};
const item = {
  requestId: 'request',
  passId: 'pass',
  templateName: 'Day pass',
  state: 'declined',
  required: true,
  askAt: 'when_added',
  policy,
};
const notice = {
  requestId: 'request',
  state: 'declined',
  revision: 2,
  required: true,
  deskRequired: true,
  askAt: 'when_added',
  policy,
  noticeDigest: 'digest',
  fields: [{ output: 'full_name', available: true, assurance: 'self' }],
};
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  takeSharingCode('desk');
});
function mount() {
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('missing session');
  session.amr = 'oidc';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60000 } },
  });
  client.setQueryData(sessionQuery.queryKey, session);
  render(
    <QueryClientProvider client={client}>
      <AccountSharing userId={session.user.id} />
    </QueryClientProvider>,
  );
}

function scan() {
  window.history.replaceState(null, '', `/account#desk=${code}`);
  captureSharingFragment();
}

const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

it('strips a scanned desk code and opens sharing without placing it in the request URL', async () => {
  scan();
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return reply(url.endsWith('/request') ? notice : { items: [item], nextCursor: null });
    }),
  );
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByLabelText('Desk code')).toHaveValue(code);
  expect(window.location.hash).toBe('');
  expect(calls.every((url) => !url.includes(code))).toBe(true);
  expect(takeSharingCode('desk')).toBeNull();
});

it.each(['pending', 'upcoming'] as const)(
  'confirms only the selected required %s request after a Lobby stop',
  async (state) => {
    scan();
    const expiresAt = Date.now() + 60000;
    const askAt = state === 'pending' ? 'when_added' : 'first_scan';
    const own = { ...item, state, askAt };
    const other = { ...own, requestId: 'other', passId: 'second', templateName: 'Second pass' };
    const optional = {
      ...own,
      required: false,
      requestId: 'optional',
      passId: 'third',
      templateName: 'Optional pass',
    };
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
        if (url.endsWith('/other/desk-preview'))
          return reply({ code: 'PROFILE_DESK_UNAVAILABLE' }, 404);
        if (url.endsWith('/request/desk-preview'))
          return reply({
            challengeId: 'challenge',
            device: 'Lobby',
            site: 'Main site',
            requestRevision: 2,
            noticeDigest: 'digest',
            expiresAt,
          });
        if (url.endsWith('/request/desk-authorize')) return reply({ ok: true, expiresAt });
        const selected = [own, other, optional].find((r) => url.endsWith(`/${r.requestId}`));
        return reply(
          selected
            ? {
                ...notice,
                state,
                askAt,
                deskRequired: false,
                requestId: selected.requestId,
                required: selected.required,
              }
            : { items: [other, own, optional], nextCursor: null },
        );
      }),
    );
    mount();
    const user = userEvent.setup();
    const reviews = await screen.findAllByRole('button', { name: 'Review' });
    const [wrong, right, extra] = reviews;
    if (!wrong || !right || !extra) throw new Error('Missing request');
    await user.click(extra);
    await screen.findByRole('button', { name: 'Allow' });
    expect(screen.queryByLabelText('Desk code')).toBeNull();
    await user.click(wrong);
    expect(await screen.findByLabelText('Desk code')).toHaveValue(code);
    await user.click(screen.getByRole('button', { name: 'Review desk' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Review desk' })).toBeEnabled());
    expect(screen.queryByRole('button', { name: 'Confirm desk' })).toBeNull();
    await user.click(right);
    expect(await screen.findByLabelText('Desk code')).toHaveValue(code);
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Review desk' }));
    expect(await screen.findByText('Main site · Lobby')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm desk' }));
    expect(await screen.findByText('Desk confirmed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check for request' })).toBeInTheDocument();
    expect(calls.filter((c) => c.url.endsWith('desk-authorize'))).toEqual([
      {
        url: expect.stringMatching(/\/request\/desk-authorize$/),
        body: {
          locator: code,
          challengeId: 'challenge',
          expectedRevision: 2,
          noticeDigest: 'digest',
        },
      },
    ]);
    expect(calls.every((c) => !c.url.includes(code))).toBe(true);
  },
);

it('keeps ordinary unlocated decisions separate from a desk handoff', async () => {
  const pending = { ...item, state: 'pending' };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      reply(
        String(input).endsWith('/request')
          ? { ...notice, deskRequired: false, state: 'pending' }
          : { items: [pending], nextCursor: null },
      ),
    ),
  );
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Show pass sharing' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Review' }));
  const details = await screen.findByRole('region', { name: 'Sharing details' });
  expect(within(details).getByRole('button', { name: 'Allow' })).toBeEnabled();
  expect(within(details).getByRole('button', { name: 'Decline' })).toBeEnabled();
  expect(screen.queryByLabelText('Desk code')).toBeNull();
});
