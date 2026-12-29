import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { clearReceiptEntry, takeReceiptEntry } from '../../lib/receipt-entry.ts';
import { type AuthedSession, sessionQuery } from '../../lib/session.ts';
import { captureSharingFragment } from '../../lib/sharing-code.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import { AccountSharing } from './account-sharing.tsx';

const locator = 'a'.repeat(32);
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
  assurance: 'endpoint',
  use: 'once',
  channel: 'email_delivery',
  durationSeconds: 3600,
  history: 'none',
  retention: 'Until visit',
  updates: 'reauthorize',
  alternative: 'Staff review',
  allowedAskAt: ['first_scan'],
  allowedRequired: [false],
  purpose: 'visit_receipt',
  outputs: ['email'],
};
const receipt = {
  requestId: 'right',
  passId: 'pass',
  templateName: 'Ticket',
  state: 'pending',
  required: false,
  askAt: 'first_scan',
  policy,
};
const other = { ...receipt, requestId: 'wrong', passId: 'other', templateName: 'Other ticket' };
const notice = {
  requestId: 'right',
  state: 'pending',
  required: false,
  askAt: 'first_scan',
  policy,
  revision: 1,
  deskRequired: false,
  noticeDigest: 'digest',
  fields: [{ output: 'email', available: true, assurance: 'endpoint' }],
};
const reply = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
function scan() {
  window.history.replaceState(null, '', `/account#receipt=${locator}`);
  captureSharingFragment();
}
function mount() {
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('Missing fixture');
  session.amr = 'oidc';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60000 } },
  });
  client.setQueryData(sessionQuery.queryKey, session);
  const view = render(
    <QueryClientProvider client={client}>
      <AccountSharing userId={session.user.id} />
    </QueryClientProvider>,
  );
  return { client, session, ...view };
}
afterEach(() => {
  clearReceiptEntry();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('survives a simulated sign-in reload and opens only the exact receipt even off the first page', async () => {
  scan();
  expect(window.location.hash).toBe('');
  // A full navigation loses module state but retains this tab's session storage.
  window.history.replaceState(null, '', '/auth/oidc/start');
  window.history.replaceState(null, '', '/account');
  const calls: { url: string; method: string; body: unknown; account: string | null }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : null,
        account: new Headers(init?.headers).get('x-passbook-account'),
      });
      if (url.endsWith('/receipt/preview')) return reply(receipt);
      if (url.endsWith('/right')) return reply(notice);
      return reply({ items: [other], nextCursor: 'next' });
    }),
  );
  mount();
  expect(await screen.findByRole('region', { name: 'Sharing details' })).toBeVisible();
  expect(screen.getByRole('region', { name: 'Sharing details' })).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled();
  expect(calls.filter((c) => c.url.endsWith('/receipt/preview'))).toEqual([
    expect.objectContaining({ method: 'POST', body: { locator }, account: 'u1' }),
  ]);
  expect(calls.filter((c) => c.url.endsWith('/right'))).toHaveLength(1);
  expect(calls.some((c) => c.url.endsWith('/wrong'))).toBe(false);
  expect(calls.some((c) => c.method === 'POST' && !c.url.endsWith('/receipt/preview'))).toBe(false);
  expect(takeReceiptEntry()).toBeNull();
});

it('does not select a different receipt when preview is stale or belongs to another user', async () => {
  scan();
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return url.endsWith('/receipt/preview')
        ? reply({ code: 'NOT_FOUND' }, 404)
        : reply({ items: [other], nextCursor: null });
    }),
  );
  mount();
  await waitFor(() => expect(calls.some((url) => url.endsWith('/receipt/preview'))).toBe(true));
  await waitFor(() => expect(takeReceiptEntry()).toBeNull());
  expect(calls.some((url) => url.endsWith('/wrong'))).toBe(false);
  expect(screen.queryByRole('region', { name: 'Sharing details' })).toBeNull();
});

it('ignores a preview returned after the signed-in account changes', async () => {
  scan();
  let finish!: (response: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return url.endsWith('/receipt/preview')
        ? waiting
        : reply({ items: [other], nextCursor: null });
    }),
  );
  const { client, session } = mount();
  await waitFor(() => expect(calls.some((url) => url.endsWith('/receipt/preview'))).toBe(true));
  act(() =>
    client.setQueryData<AuthedSession>(sessionQuery.queryKey, {
      ...session,
      user: { ...session.user, id: 'u2' },
    }),
  );
  await act(async () => {
    finish(reply(receipt));
    await Promise.resolve();
  });
  expect(calls.some((url) => url.endsWith('/right'))).toBe(false);
  expect(screen.queryByRole('region', { name: 'Sharing details' })).toBeNull();
});

it('keeps an explicit review selected when a receipt preview arrives late', async () => {
  scan();
  let finish!: (response: Response) => void;
  const waiting = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/receipt/preview')) return waiting;
      if (url.endsWith('/wrong')) return reply({ ...notice, requestId: 'wrong' });
      return reply({ items: [other], nextCursor: null });
    }),
  );
  mount();
  await waitFor(() => expect(calls.some((url) => url.endsWith('/receipt/preview'))).toBe(true));
  (await screen.findByRole('button', { name: 'Review' })).click();
  await screen.findByRole('region', { name: 'Sharing details' });
  await act(async () => {
    finish(reply(receipt));
    await Promise.resolve();
  });
  expect(calls.some((url) => url.endsWith('/right'))).toBe(false);
  expect(screen.getByRole('region', { name: 'Sharing details' })).toBeVisible();
});
