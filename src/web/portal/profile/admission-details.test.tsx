import { render, screen, waitFor } from '@testing-library/react';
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
afterEach(() => vi.clearAllMocks());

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
    .mockResolvedValueOnce([{ ...choice, title: 'Guest ticket', passId: 'ticket' }])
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
  await user.click(await screen.findByRole('button', { name: 'Review ticket' }));
  expect(await screen.findByText('Separate ticket')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(api.post).toHaveBeenLastCalledWith(
      path,
      expect.anything(),
      {
        selection: expect.objectContaining({
          role: 'guest',
          code,
          passId: 'ticket',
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
