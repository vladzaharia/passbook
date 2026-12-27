import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { DeskHandoff } from './desk-handoff.tsx';

vi.mock('../../lib/step-up.ts', () => ({ runFresh: (action: () => Promise<void>) => action() }));
const locator = 'A'.repeat(43);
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
const reply = (value: unknown) =>
  new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('requires the displayed terms, confirms the named desk, and asks the beneficiary before reset', async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, body });
      if (url.endsWith('desk-preview'))
        return reply({
          challengeId: 'challenge',
          device: 'Front device',
          site: 'Main site',
          expiresAt: 1800000000000,
          requestRevision: 2,
          noticeDigest: 'digest',
        });
      if (url.endsWith('desk-authorize')) return reply({ ok: true, expiresAt: 1800000000000 });
      if (url.endsWith('desk-reset') && init?.method === 'POST')
        return reply({ approvalId: 'approval', expiresAt: 1800000000000 });
      if (url.endsWith('desk-reset'))
        return reply({
          invitationId: 'invitation',
          expiresAt: 1800000000000,
          revision: 2,
          noticeDigest: 'digest',
          policy,
          fields: [{ output: 'full_name', available: true, assurance: 'self' }],
        });
      throw new Error('unexpected request');
    }),
  );
  const user = userEvent.setup();
  render(
    <DeskHandoff
      requestId="request"
      expectedRevision={2}
      userId="user"
      current={() => true}
      noticeDigest="digest"
    />,
  );
  await user.type(screen.getByLabelText('Desk code'), locator);
  await user.click(screen.getByRole('button', { name: 'Review desk' }));
  expect(await screen.findByText('Main site · Front device')).toBeInTheDocument();
  expect(calls.find((c) => c.url.endsWith('desk-preview'))?.body).toEqual({ locator });
  expect(calls.filter((c) => c.url.endsWith('desk-authorize'))).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Confirm desk' }));
  expect(await screen.findByText('Desk confirmed')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Check for request' }));
  await user.click(await screen.findByRole('button', { name: 'Allow for this visit' }));
  await screen.findByText('Continue with staff');
  await waitFor(() =>
    expect(calls.filter((c) => c.url.endsWith('desk-reset') && c.body)).toHaveLength(1),
  );
  expect(calls.find((c) => c.url.endsWith('desk-reset') && c.body)?.body).toEqual({
    invitationId: 'invitation',
    expectedRevision: 2,
    noticeDigest: 'digest',
  });
});
it.each(['terms', 'revision'])('does not confirm a desk with a different %s', async (mismatch) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      reply({
        challengeId: 'challenge',
        device: 'Front device',
        site: 'Main site',
        expiresAt: 1800000000000,
        requestRevision: mismatch === 'revision' ? 3 : 2,
        noticeDigest: mismatch === 'terms' ? 'changed' : 'digest',
      }),
    ),
  );
  const user = userEvent.setup();
  render(
    <DeskHandoff
      requestId="request"
      expectedRevision={2}
      userId="user"
      current={() => true}
      noticeDigest="digest"
    />,
  );
  await user.type(screen.getByLabelText('Desk code'), locator);
  await user.click(screen.getByRole('button', { name: 'Review desk' }));
  expect(await screen.findByText('Request changed. Close and review again.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirm desk' })).not.toBeInTheDocument();
});

it('opens a pending reset only for an explicit owner decision', async () => {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
    init?.method === 'POST'
      ? reply({ approvalId: 'approval', expiresAt: 1800000000000 })
      : reply({
          invitationId: 'invitation',
          expiresAt: 1800000000000,
          revision: 2,
          noticeDigest: 'digest',
          policy,
          fields: [{ output: 'full_name', available: true, assurance: 'self' }],
        }),
  );
  vi.stubGlobal('fetch', fetcher);
  const user = userEvent.setup();
  render(
    <DeskHandoff
      requestId="request"
      expectedRevision={2}
      userId="user"
      current={() => true}
      noticeDigest="digest"
      resetPending
    />,
  );
  expect(screen.getByText('Request ready')).toBeInTheDocument();
  expect(fetcher).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Check for request' }));
  expect(fetcher).toHaveBeenCalledTimes(1);
  await user.click(await screen.findByRole('button', { name: 'Allow for this visit' }));
  expect(await screen.findByText('Continue with staff')).toBeInTheDocument();
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('removes a preview at expiry without issuing any authorization', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const expiresAt = Date.now() + 30000;
  const fetcher = vi.fn(async () =>
    reply({
      challengeId: 'challenge',
      device: 'Lobby',
      site: 'Main site',
      expiresAt,
      requestRevision: 2,
      noticeDigest: 'digest',
    }),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <DeskHandoff
      requestId="request"
      expectedRevision={2}
      initialLocator={locator}
      userId="user"
      current={() => true}
      noticeDigest="digest"
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Review desk' }));
  });
  expect(screen.getByRole('button', { name: 'Confirm desk' })).toBeEnabled();
  act(() => vi.advanceTimersByTime(30000));
  expect(screen.getByText('Desk request expired.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Confirm desk' })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
