import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { captureSharingFragment } from '../../lib/sharing-code.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import { VisitSharing } from './visit-sharing.tsx';

const code = 'B'.repeat(43);
const terms = {
  policyId: 'policy',
  version: 1,
  familyId: 'family',
  recipientId: 'recipient',
  recipient: 'Northwind',
  audienceId: 'staff',
  audience: 'Staff',
  action: 'check_in',
  beneficiary: 'pass_beneficiary',
  assurance: 'self',
  use: 'once',
  channel: 'staff_view',
  durationSeconds: 3600,
  history: 'none',
  retention: 'Until checkout',
  updates: 'reauthorize',
  alternative: 'Show ID at the desk',
  allowedAskAt: ['first_scan'],
  allowedRequired: [true],
  purpose: 'day_pass_eligibility',
  outputs: ['full_name'],
};
const reply = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
function setup(available = true, lobby = false) {
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('Missing fixture');
  session.amr = 'oidc';
  const client = new QueryClient();
  client.setQueryData(sessionQuery.queryKey, session);
  const writes: RequestInit[] = [];
  const calls = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith('/preview'))
      return reply({
        passId: 'pass-123456',
        templateName: 'Skating pass',
        device: 'West door',
        ...(lobby ? { staffedDesk: true } : {}),
        site: 'Rink A',
        expiresAt: Date.now() + 50_000,
        notice: {
          requestId: 'request',
          state: 'pending',
          revision: 2,
          required: true,
          deskRequired: false,
          askAt: 'first_scan',
          policy: terms,
          noticeDigest: 'displayed',
          fields: [{ output: 'full_name', available, assurance: available ? 'self' : null }],
        },
      });
    if (init?.method === 'POST') writes.push(init);
    return reply({ requestId: 'request', decisionId: 'decision', state: 'approved', revision: 3 });
  });
  vi.stubGlobal('fetch', calls);
  history.replaceState({}, '', '/account#visit=' + code);
  captureSharingFragment();
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <VisitSharing userId={session.user.id} />
      </QueryClientProvider>
    </StrictMode>,
  );
  return { user: userEvent.setup(), calls, writes, session, client };
}
afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
});
it('opens the private visit once, binds approval to the exact terms, and clears the prompt', async () => {
  const { user, calls, writes, session } = setup();
  await screen.findByText('Skating pass · 123456');
  expect(location.hash).toBe('');
  expect(screen.getByText('Rink A · West door')).toBeVisible();
  expect(calls.mock.calls).toHaveLength(1);
  expect(writes).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Accept' }));
  await screen.findByText('Allowed. Return to the scanner.');
  expect(writes).toHaveLength(1);
  expect(new Headers(writes[0]?.headers).get('x-passbook-account')).toBe(session.user.id);
  expect(JSON.parse(String(writes[0]?.body))).toEqual({
    operation: 'accept',
    expectedRevision: 2,
    noticeDigest: 'displayed',
    locator: code,
  });
  expect(calls.mock.calls.every(([input]) => !String(input).includes(code))).toBe(true);
  expect(document.body.textContent).not.toContain('Skating pass');
});
it('asks for desk consent explicitly on a private phone after a kiosk scan', async () => {
  const { user, writes } = setup(true, true);
  expect(await screen.findByText('Rink A · West door · At the desk')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Accept at the desk' }));
  expect(await screen.findByText('Allowed. Show this pass at the desk.')).toBeVisible();
  expect(JSON.parse(String(writes[0]?.body))).toMatchObject({
    operation: 'accept',
    staffedDesk: true,
  });
});
it('cannot accept missing fields or act after an account switch', async () => {
  const { user, writes, client } = setup(false);
  expect(await screen.findByRole('button', { name: 'Accept' })).toBeDisabled();
  client.setQueryData(sessionQuery.queryKey, sessionFixture('anon'));
  await user.click(screen.getByRole('button', { name: 'Decline' }));
  expect(writes).toEqual([]);
});
