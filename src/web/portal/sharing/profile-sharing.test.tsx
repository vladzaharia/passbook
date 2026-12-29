import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { json, renderApp, sessionFixture } from '../../lib/test-utils.tsx';
import { ProfileSharing } from './profile-sharing.tsx';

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
  allowedAskAt: ['when_added'],
  allowedRequired: [false, true],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
};
const item = {
  requestId: 'request',
  passId: 'pass',
  templateName: 'Day ticket',
  state: 'pending',
  required: true,
  askAt: 'when_added',
  policy,
};
const notice = {
  requestId: item.requestId,
  state: item.state,
  required: item.required,
  askAt: item.askAt,
  policy: item.policy,
  revision: 1,
  deskRequired: false,
  noticeDigest: 'notice',
  fields: [{ output: 'full_name', available: true, assurance: 'self' }],
};
const reply = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
afterEach(() => vi.unstubAllGlobals());
function mount(atAddition = false) {
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('Missing fixture');
  session.amr = 'oidc';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  client.setQueryData(sessionQuery.queryKey, session);
  const view = render(
    <QueryClientProvider client={client}>
      <ProfileSharing
        session={session}
        passId={atAddition ? 'pass' : undefined}
        atAddition={atAddition}
      />
    </QueryClientProvider>,
  );
  return { session, client, ...view };
}

it('shows scoped terms before an explicit choice and sends the displayed revision and digest', async () => {
  const writes: RequestInit[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'https://wallet.test');
      if (url.pathname.endsWith('/request')) {
        if (init?.method === 'POST') {
          writes.push(init);
          return reply({
            decisionId: 'decision',
            requestId: 'request',
            state: 'approved',
            revision: 2,
          });
        }
        return reply(notice);
      }
      return reply({ items: [item], nextCursor: null });
    }),
  );
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByText('Staff review')).toBeInTheDocument();
  expect(screen.getByText('Required for check-in')).toBeInTheDocument();
  expect(screen.getByText('Name')).toBeInTheDocument();
  expect(writes).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Allow' }));
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(JSON.parse(String(writes[0]?.body))).toEqual({
    operation: 'accept',
    expectedRevision: 1,
    noticeDigest: 'notice',
  });
  expect(new Headers(writes[0]?.headers).get('x-passbook-account')).toBe('u1');
  expect(new Headers(writes[0]?.headers).get('idempotency-key')).toBeTruthy();
});

it('hides an old account immediately and ignores a late private response', async () => {
  let finish!: (response: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => waiting),
  );
  const { client } = mount();
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  const next = sessionFixture('user');
  if (!next.authenticated) throw new Error('Missing fixture');
  next.user.id = 'u2';
  next.amr = 'oidc';
  act(() => client.setQueryData(sessionQuery.queryKey, next));
  await act(async () => {
    finish(reply({ items: [item], nextCursor: null }));
    await waiting;
  });
  expect(screen.queryByText('Arc')).toBeNull();
});

it('shows a prior required refusal as a desk referral instead of a new choice', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://wallet.test');
      return reply(
        url.pathname.endsWith('/request')
          ? { ...notice, state: 'declined', deskRequired: true }
          : { items: [{ ...item, state: 'declined' }], nextCursor: null },
      );
    }),
  );
  const user = userEvent.setup();
  mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByText('Please see the desk.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
});
it('distinguishes two tickets in Account and closes the private list without caching it', async () => {
  const user = userEvent.setup();
  const inbox = vi.fn(() =>
    json({
      items: [
        { ...item, passId: 'first-bc4511' },
        { ...item, passId: 'second-bc4599', requestId: 'other' },
      ],
      nextCursor: null,
    }),
  );
  const { queryClient } = await renderApp('/account', {
    amr: 'oidc',
    handlers: {
      '/api/v1/me/emails': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/sessions': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/profile/sharing': inbox,
    },
  });
  const open = await screen.findByRole('button', { name: 'Show pass sharing' });
  expect(inbox).not.toHaveBeenCalled();
  await user.click(open);
  expect(await screen.findByText(/Day ticket · BC4511/)).toBeInTheDocument();
  expect(screen.getByText(/Day ticket · BC4599/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Hide pass sharing' }));
  expect(screen.queryByText(/Day ticket · BC4511/)).toBeNull();
  expect(JSON.stringify(queryClient.getQueriesData({}))).not.toContain('first-bc4511');
});
it('advances only the reviewed Test profile and refreshes its revision without giving consent', async () => {
  const writes: RequestInit[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'https://wallet.test').pathname;
      if (init?.method === 'POST') {
        expect(path).toBe('/api/v1/me/profile/sharing/request/sample');
        writes.push(init);
        return reply({ ...notice, sample: { revision: 2, projection: 'pending' } });
      }
      if (path.endsWith('/request'))
        return reply({ ...notice, sample: { revision: 1, projection: 'inactive' } });
      return reply({ items: [item], nextCursor: null });
    }),
  );
  const user = userEvent.setup();
  const { session } = mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByText('Test profile · Version 1')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Change Test profile' }));
  expect(await screen.findByText('Test profile · Version 2 · Updating')).toBeInTheDocument();
  expect(writes).toHaveLength(1);
  expect(JSON.parse(String(writes[0]?.body))).toEqual({
    expectedUserId: session.user.id,
    expectedRevision: 1,
    sampleRevision: 1,
  });
  expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
});

it('shows delegated terms without offering edits, decisions or ungranted previews', async () => {
  const user = userEvent.setup();
  const preview = { ...item, delegation: 'preview' };
  const list = { ...item, requestId: 'listed', passId: 'listed-pass', delegation: 'list' };
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    String(input).endsWith('/request')
      ? reply(preview)
      : reply({ items: [preview, list], nextCursor: null }),
  );
  vi.stubGlobal('fetch', fetch);
  mount();
  const review = await screen.findByRole('button', { name: 'Review' });
  expect(screen.getByText('Read only')).toBeInTheDocument();
  await user.click(review);
  expect(await screen.findByText('Shared with')).toBeInTheDocument();
  expect(screen.getByText('Name')).toBeInTheDocument();
  expect(screen.queryByText(/unavailable|Test profile · Version/)).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Allow|Decline|Withdraw|Change Test profile/ }),
  ).toBeNull();
  expect(
    fetch.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/listed')),
  ).toEqual([]);
});

it('clears an inbox item when the server refuses a withdrawn preview', async () => {
  const user = userEvent.setup();
  const preview = { ...item, delegation: 'preview' };
  let revoked = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/request')) {
        revoked = true;
        return new Response(JSON.stringify({ code: 'not_found', detail: 'Unavailable' }), {
          status: 404,
          headers: { 'content-type': 'application/problem+json' },
        });
      }
      return reply({ items: revoked ? [] : [preview], nextCursor: null });
    }),
  );
  mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByText('No sharing requests')).toBeInTheDocument();
  expect(screen.queryByText('Arc')).toBeNull();
});
it.each(['accept', 'decline'])(
  'offers only a specifically delegated %s choice',
  async (operation) => {
    const writes: RequestInit[] = [];
    const preview = { ...item, delegation: 'preview' };
    const delegationId = 'permission';
    const decision = { actions: [{ operation, delegationId }], revision: 1, noticeDigest: 'one' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'POST') {
          writes.push(init);
          return reply({
            decisionId: 'decision',
            requestId: 'request',
            state: operation === 'accept' ? 'approved' : 'declined',
            revision: 2,
          });
        }
        return String(input).endsWith('/request')
          ? reply({ ...preview, decision })
          : reply({ items: [preview], nextCursor: null });
      }),
    );
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('button', { name: 'Review' }));
    const action = await screen.findByRole('button', {
      name: operation === 'accept' ? 'Allow' : 'Decline',
    });
    expect(
      screen.queryByRole('button', { name: operation === 'accept' ? 'Decline' : 'Allow' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: /Withdraw|Change Test profile/ })).toBeNull();
    expect(writes).toHaveLength(0);
    await user.click(action);
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(JSON.parse(String(writes[0]?.body))).toEqual({
      operation,
      delegationId,
      expectedRevision: 1,
      noticeDigest: 'one',
    });
  },
);

it('issues an account-bound preview code and revokes its current accepted revision', async () => {
  const invitation = 'A'.repeat(43);
  const writes: { path: string; body: unknown }[] = [];
  let grant: Record<string, unknown> | undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'https://wallet.test').pathname;
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        writes.push({ path, body });
        if (path.endsWith('/revoke')) {
          grant = undefined;
          return reply({ ok: true });
        }
        const result = {
          requestId: 'request',
          action: 'preview',
          id: 'right',
          revision: 1,
          expiresAt: body.expiresAt,
          invitation,
        };
        const { invitation: _ignored, ...sensitiveFree } = result;
        grant = { ...sensitiveFree, revision: 2, accepted: true };
        return reply(result);
      }
      return path.endsWith('/request')
        ? reply({ ...notice, delegations: grant ? [grant] : [] })
        : reply({ items: [item], nextCursor: null });
    }),
  );
  const user = userEvent.setup();
  const { session } = mount();
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  await user.click(await screen.findByRole('button', { name: 'Delegate' }));
  await user.click(await screen.findByRole('button', { name: 'Create invitation' }));
  expect(await screen.findByText(`pass.${invitation}`)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Close invitation' }));
  expect(await screen.findByText(/Review request · Invitation accepted/)).toBeVisible();
  expect(screen.getByText(/When added · Needs a decision/)).not.toHaveClass('line-clamp-3');
  expect(screen.getByRole('button', { name: 'Allow' })).toBeVisible();
  await user.click(await screen.findByRole('button', { name: 'Revoke' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull());
  expect(screen.queryByText(`pass.${invitation}`)).toBeNull();
  expect(writes).toEqual([
    {
      path: '/api/v1/me/profile/passes/pass/delegations',
      body: {
        expectedUserId: session.user.id,
        requestId: 'request',
        action: 'preview',
        expiresAt: expect.any(Number),
      },
    },
    {
      path: '/api/v1/me/profile/passes/pass/delegations/right/revoke',
      body: {
        expectedUserId: session.user.id,
        revision: 2,
      },
    },
  ]);
});

it('opens only the redeemed preview without acquiring a listing or another decision right', async () => {
  const invitation = 'B'.repeat(43);
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'https://wallet.test').pathname;
      if (init?.method === 'POST') {
        writes.push({ path, body: JSON.parse(String(init.body)) });
        return reply({
          requestId: 'request',
          action: 'preview',
          id: 'right',
          revision: 2,
          expiresAt: Date.now() + 60000,
        });
      }
      return path.endsWith('/request')
        ? reply({ ...item, delegation: 'preview' })
        : reply({ items: [], nextCursor: null });
    }),
  );
  const user = userEvent.setup();
  const { session } = mount();
  await user.click(await screen.findByRole('button', { name: 'Use invitation' }));
  const submit = screen.getByRole('button', { name: 'Accept invitation' });
  expect(submit).toBeDisabled();
  await user.type(
    screen.getByRole('textbox', { name: 'Sharing invitation code' }),
    `pass.${invitation}`,
  );
  await user.click(submit);
  expect(await screen.findByText('Day ticket · PASS')).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Delegate|Allow|Decline|Withdraw|Change Test profile/ }),
  ).toBeNull();
  expect(writes).toEqual([
    {
      path: '/api/v1/me/profile/passes/pass/delegations/accept',
      body: {
        expectedUserId: session.user.id,
        invitation,
      },
    },
  ]);
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(screen.queryByText('Day ticket · PASS')).toBeNull();
});

it('opens a single pending at-addition question on its own pass without deciding', async () => {
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'https://wallet.test');
    if (url.pathname.endsWith('/request')) return reply(notice);
    expect(url.searchParams.get('passId')).toBe('pass');
    return reply({ items: [item], nextCursor: null });
  });
  vi.stubGlobal('fetch', fetch);
  mount(true);
  expect(await screen.findByText('Required for check-in')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Decline' })).toBeEnabled();
  expect(fetch.mock.calls).toHaveLength(2);
});

it('keeps separate required and optional questions and leaves first-scan review unopened', async () => {
  const receipt = {
    ...item,
    required: false,
    requestId: 'receipt',
    policy: {
      ...policy,
      purpose: 'visit_receipt',
      outputs: ['email'],
      channel: 'email_delivery',
      assurance: 'endpoint',
      allowedRequired: [false],
    },
  };
  const fetch = vi.fn(async () => reply({ items: [item, receipt], nextCursor: null }));
  vi.stubGlobal('fetch', fetch);
  mount(true);
  expect(await screen.findAllByRole('button', { name: 'Review' })).toHaveLength(2);
  expect(screen.getByText(/Visit receipt · Optional/)).toBeVisible();
  expect(screen.getByText(/Check-in eligibility · Required/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('never opens a first-scan question during addition', async () => {
  const fetch = vi.fn(async () =>
    reply({
      items: [{ ...item, askAt: 'first_scan', state: 'upcoming' }],
      nextCursor: null,
    }),
  );
  vi.stubGlobal('fetch', fetch);
  mount(true);
  await screen.findByRole('button', { name: 'Review' });
  expect(screen.getByText(/At first scan/)).not.toHaveTextContent('First scan · At first scan');
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(['approved', 'used'])(
  'shows the Test receipt as %s with the matching controls',
  async (state) => {
    const receipt = {
      ...item,
      required: false,
      state,
      policy: {
        ...policy,
        purpose: 'visit_receipt',
        outputs: ['email'],
        channel: 'email_delivery',
        assurance: 'endpoint',
        allowedRequired: [false],
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        reply(
          String(input).endsWith('/request')
            ? {
                ...notice,
                state,
                required: false,
                policy: receipt.policy,
                fields: [{ output: 'email', available: true, assurance: 'endpoint' }],
              }
            : { items: [receipt], nextCursor: null },
        ),
      ),
    );
    mount();
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Review' }));
    expect(await screen.findByText('Test email · No email sent')).toBeVisible();
    if (state === 'used') {
      expect(screen.getByText(/Captured once/)).toBeVisible();
      expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    } else expect(screen.getByRole('button', { name: 'Withdraw' })).toBeEnabled();
  },
);

it('refreshes an updating projection while the same review stays open', async () => {
  const approved = { ...notice, state: 'approved', sample: { revision: 2, projection: 'pending' } };
  const fetch = vi.fn(async (input: RequestInfo | URL) =>
    reply(
      String(input).endsWith('/request')
        ? approved
        : { items: [{ ...item, state: 'approved' }], nextCursor: null },
    ),
  );
  vi.stubGlobal('fetch', fetch);
  mount();
  const review = await screen.findByRole('button', { name: 'Review' });
  vi.useFakeTimers();
  try {
    await act(async () => review.click());
    expect(screen.getByText(/Updating/)).toBeVisible();
    approved.sample.projection = 'current';
    const reads = fetch.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(fetch).toHaveBeenCalledTimes(reads);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenCalledTimes(reads + 1);
    expect(screen.getByText(/Up to date/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeEnabled();
  } finally {
    vi.useRealTimers();
  }
});
