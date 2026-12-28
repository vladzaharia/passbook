import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AdmissionDetails } from './admission-details.tsx';

vi.mock('../../lib/step-up.ts', () => ({ runFresh: (fn: () => Promise<void>) => fn() }));
vi.mock('../../lib/api.ts', () => ({ api: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

import { api } from '../../lib/api.ts';

const code = 'A'.repeat(43);
const choice = {
  event: 'Launch day',
  device: 'Front desk',
  title: 'Membership',
  maxGuests: 2,
  maxIncluded: 2,
  scopeId: 'event',
  scannerId: 'scanner',
  sessionId: 'session',
  passId: 'member',
  operationKey: '01900000-0000-7000-8000-000000000001',
};
const expiry = Date.now() + 60000;
const approve = { id: 'approval', expiresAt: expiry };
const memberPreview = {
  event: choice.event,
  device: choice.device,
  role: 'member',
  entrants: 3,
  included: 1,
  remaining: 2,
  digest: 'd'.repeat(64),
};
const path = '/api/v1/me/admission-preselections';
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('invites the ticket holder and sends only their approval with the included seat', async () => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue([choice]);
  vi.mocked(api.post)
    .mockResolvedValueOnce({ id: 'invite', code, expiresAt: expiry })
    .mockResolvedValueOnce({ status: 'approved', approvalId: 'guest', expiresAt: expiry })
    .mockResolvedValueOnce(memberPreview)
    .mockResolvedValueOnce(approve);
  const page = render(<AdmissionDetails userId="member-user" />);
  expect(api.get).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Show' }));
  await user.click(await screen.findByRole('button', { name: 'Invite ticket holder' }));
  await user.click(screen.getByRole('button', { name: 'Create invitation' }));
  expect(await screen.findByText(code)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Check approval' }));
  await user.click(await screen.findByRole('button', { name: 'Ticket + 1 included' }));
  expect(await screen.findByText('Admit 3')).toBeVisible();
  expect(screen.queryByText(code)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  expect(await screen.findByText('Approved')).toBeVisible();
  expect(api.post).toHaveBeenLastCalledWith(
    path,
    expect.anything(),
    {
      selection: expect.objectContaining({
        role: 'member',
        included: 1,
        guestApprovals: ['guest'],
        passId: 'member',
        expectedUserId: 'member-user',
      }),
      digest: memberPreview.digest,
    },
    expect.objectContaining({ headers: { 'x-passbook-account': 'member-user' } }),
  );
  page.rerender(<AdmissionDetails userId="different" />);
  expect(screen.queryByText('Approved')).toBeNull();
});

it('makes an independent guest approve only their own reserved ticket at the exact desk', async () => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue([]);
  vi.mocked(api.post)
    .mockResolvedValueOnce([
      { ...choice, title: 'Guest ticket', passId: 'ticket-12345678' },
      { ...choice, title: 'Guest ticket', passId: 'ticket-87654321' },
    ])
    .mockResolvedValueOnce({
      ...memberPreview,
      role: 'guest',
      entrants: 1,
      included: 0,
      remaining: null,
    })
    .mockResolvedValueOnce(approve);
  render(<AdmissionDetails userId="guest-user" />);
  await user.click(screen.getByRole('button', { name: 'Show' }));
  await user.click(await screen.findByRole('button', { name: 'Use a guest ticket' }));
  await user.type(screen.getByRole('textbox', { name: 'Guest invitation code' }), code);
  await user.click(screen.getByRole('button', { name: 'Find tickets' }));
  const reviews = await screen.findAllByRole('button', { name: 'Review ticket' });
  expect(screen.getByText('Guest ticket · Pass 12345678')).toBeVisible();
  expect(screen.getByText('Guest ticket · Pass 87654321')).toBeVisible();
  expect(reviews[1]).toHaveAccessibleDescription('Guest ticket · Pass 87654321');
  await user.click(reviews[1]!);
  expect(await screen.findByText('Separate ticket')).toBeVisible();
  expect(screen.getByText('Guest ticket · Pass 87654321')).toBeVisible();
  expect(screen.queryByText('Guest ticket · Pass 12345678')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenLastCalledWith(
      path,
      expect.anything(),
      {
        selection: expect.objectContaining({
          role: 'guest',
          code,
          passId: 'ticket-87654321',
          expectedUserId: 'guest-user',
          operationKey: choice.operationKey,
        }),
        digest: memberPreview.digest,
      },
      expect.objectContaining({ headers: { 'x-passbook-account': 'guest-user' } }),
    ),
  );
  expect(screen.queryByText(code)).toBeNull();
});

it('keeps the selected membership identifiable when both the title and last eight characters match', async () => {
  const user = userEvent.setup();
  const first = { ...choice, passId: 'membership-A-23456789' };
  const second = {
    ...choice,
    passId: 'membership-B-23456789',
    operationKey: '01900000-0000-7000-8000-000000000002',
  };
  vi.mocked(api.get).mockResolvedValue([first, second]);
  vi.mocked(api.post).mockResolvedValueOnce({ ...memberPreview, entrants: 2 });
  render(<AdmissionDetails userId="member-user" />);
  await user.click(screen.getByRole('button', { name: 'Show' }));
  const actions = await screen.findAllByRole('button', { name: '1 guest' });
  expect(screen.getByText('Membership · Pass membership-A-23456789')).toBeVisible();
  await user.click(actions[1]!);
  expect(await screen.findByText('Admit 2')).toBeVisible();
  expect(screen.getByText('Membership · Pass membership-B-23456789')).toBeVisible();
  expect(screen.queryByText('Membership · Pass membership-A-23456789')).toBeNull();
  expect(api.post).toHaveBeenLastCalledWith(
    `${path}/preview`,
    expect.anything(),
    expect.objectContaining({ passId: second.passId, included: 1, guestApprovals: [] }),
    expect.anything(),
  );
});

it('keeps two tickets independent and confirms only their own approvals', async () => {
  const user = userEvent.setup();
  const next = 'B'.repeat(43);
  vi.mocked(api.get).mockResolvedValue([choice]);
  vi.mocked(api.post)
    .mockResolvedValueOnce({ id: 'invite', code, expiresAt: expiry })
    .mockResolvedValueOnce({ status: 'approved', approvalId: 'first', expiresAt: expiry })
    .mockResolvedValueOnce({ id: 'invite2', code: next, expiresAt: expiry })
    .mockResolvedValueOnce({ status: 'approved', approvalId: 'second', expiresAt: expiry })
    .mockResolvedValueOnce({ ...memberPreview, included: 0, remaining: null })
    .mockResolvedValueOnce(approve);
  render(<AdmissionDetails userId="member-user" />);
  const click = async (name: string) => user.click(await screen.findByRole('button', { name }));
  await click('Show');
  await click('Invite ticket holder');
  await click('Create invitation');
  await click('Check approval');
  await click('Invite another ticket holder');
  expect(await screen.findByText(next)).toBeVisible();
  expect(screen.queryByText(code)).toBeNull();
  expect(api.post).toHaveBeenLastCalledWith(
    `${path}/invite`,
    expect.anything(),
    expect.objectContaining({
      slot: 2,
      operationKey: choice.operationKey,
      passId: choice.passId,
      expectedUserId: 'member-user',
    }),
    expect.anything(),
  );
  await click('Check approval');
  await click('Review two tickets');
  expect(await screen.findByText('2 tickets')).toBeVisible();
  expect(screen.queryByText(next)).toBeNull();
  await click('Approve');
  expect(await screen.findByText('Approved')).toBeVisible();
  expect(api.post).toHaveBeenLastCalledWith(
    path,
    expect.anything(),
    {
      selection: expect.objectContaining({
        included: 0,
        guestApprovals: ['first', 'second'],
        passId: 'member',
      }),
      digest: memberPreview.digest,
    },
    expect.anything(),
  );
});

it('does not offer a second invitation or an included guest at a one-guest limit', async () => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue([{ ...choice, maxGuests: 1, maxIncluded: 1 }]);
  vi.mocked(api.post)
    .mockResolvedValueOnce({ id: 'invite', code, expiresAt: expiry })
    .mockResolvedValueOnce({ status: 'approved', approvalId: 'first', expiresAt: expiry });
  render(<AdmissionDetails userId="member-user" />);
  for (const name of ['Show', 'Invite ticket holder', 'Create invitation', 'Check approval'])
    await user.click(await screen.findByRole('button', { name }));
  expect(await screen.findByRole('button', { name: 'Ticket only' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Invite another ticket holder' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Ticket + 1 included' })).toBeNull();
});

it.each([0, 1, 2])('offers independent tickets with %i included uses left', async (maxIncluded) => {
  const user = userEvent.setup();
  vi.mocked(api.get).mockResolvedValue([{ ...choice, maxIncluded }]);
  vi.mocked(api.post)
    .mockResolvedValueOnce({ id: 'invite', code, expiresAt: expiry })
    .mockResolvedValueOnce({ status: 'approved', approvalId: 'first', expiresAt: expiry });
  render(<AdmissionDetails userId="member-user" />);
  await user.click(screen.getByRole('button', { name: 'Show' }));
  expect(await screen.findByRole('button', { name: 'Invite ticket holder' })).toBeVisible();
  expect(!!screen.queryByRole('button', { name: '1 guest' })).toBe(maxIncluded >= 1);
  expect(!!screen.queryByRole('button', { name: '2 guests' })).toBe(maxIncluded >= 2);
  for (const name of ['Invite ticket holder', 'Create invitation', 'Check approval'])
    await user.click(await screen.findByRole('button', { name }));
  expect(screen.getByRole('button', { name: 'Invite another ticket holder' })).toBeVisible();
  expect(!!screen.queryByRole('button', { name: 'Ticket + 1 included' })).toBe(maxIncluded >= 1);
});

async function approveGuests() {
  vi.mocked(api.get).mockResolvedValue([choice]);
  vi.mocked(api.post)
    .mockResolvedValueOnce({ ...memberPreview, included: 2 })
    .mockResolvedValueOnce(approve);
  render(<AdmissionDetails userId="member-user" />);
  for (const name of ['Show', '2 guests', 'Approve']) {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });
  }
}

it('retains the exact approved party and cancellation after collapsing the account card', async () => {
  await approveGuests();
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getByText('Admit 3')).toBeVisible();
  expect(screen.getByText('2 included · 2 left')).toBeVisible();
  expect(api.get).toHaveBeenCalledOnce();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  });
  expect(api.delete).toHaveBeenCalledWith(
    `${path}/${approve.id}`,
    expect.objectContaining({ headers: { 'x-passbook-account': 'member-user' } }),
  );
  expect(screen.queryByText('Approved')).toBeNull();
  expect(screen.getByRole('button', { name: '2 guests' })).toBeVisible();
});

it('expires the approval while collapsed and requests fresh choices on return', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(expiry - 60000);
  await approveGuests();
  expect(screen.getByRole('status')).toHaveTextContent('Approved · 60s left');
  fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
  act(() => vi.advanceTimersByTime(60000));
  fireEvent.click(screen.getByRole('button', { name: 'Show' }));
  expect(screen.getByRole('status')).toHaveTextContent('Approval expired');
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Choose again' }));
  });
  expect(api.get).toHaveBeenCalledTimes(2);
  expect(api.delete).not.toHaveBeenCalled();
});
