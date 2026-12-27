import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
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
  allowedAskAt: ['when_added'],
  allowedRequired: [true],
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
it('strips a scanned desk code and opens sharing without placing it in the request URL', async () => {
  window.history.replaceState(null, '', `/account#desk=${code}`);
  captureSharingFragment();
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      return new Response(
        JSON.stringify(url.endsWith('/request') ? notice : { items: [item], nextCursor: null }),
        { headers: { 'content-type': 'application/json' } },
      );
    }),
  );
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('missing session');
  session.amr = 'oidc';
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60000 } },
  });
  client.setQueryData(sessionQuery.queryKey, session);
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <AccountSharing userId={session.user.id} />
    </QueryClientProvider>,
  );
  await user.click(await screen.findByRole('button', { name: 'Review' }));
  expect(await screen.findByLabelText('Desk code')).toHaveValue(code);
  expect(window.location.hash).toBe('');
  expect(calls.every((url) => !url.includes(code))).toBe(true);
  expect(takeSharingCode('desk')).toBeNull();
});
