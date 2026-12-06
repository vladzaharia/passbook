import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/web/lib/api.ts', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

import { ScanHelpAdminQuerySchema } from '@/shared/contracts/scan-help.ts';
import { DeviceRequests } from './device-requests.tsx';
import { renderRouted } from './test-router.tsx';

const item = (id: string, topic: string, state: string) => ({
  id,
  topic,
  state,
  raisedAt: 1_800_000_000_000,
});
const view = (canManage = true) =>
  renderRouted(
    <DeviceRequests
      scannerId="sc1"
      name="Front desk"
      timeZone="America/Los_Angeles"
      canManage={canManage}
    />,
  );

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('DeviceRequests', () => {
  it('lists today for the scanner', async () => {
    get.mockResolvedValue({ items: [item('r1', 'let_in_again', 'approved')], nextCursor: null });
    await view();
    expect(await screen.findByText('Let in again')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(get.mock.calls[0]?.[2].query).toMatchObject({ scannerId: 'sc1' });
    expect(typeof get.mock.calls[0]?.[2].query.from).toBe('number');
    // The server's query schema is strict: an unknown key is a 400.
    expect(ScanHelpAdminQuerySchema.safeParse(get.mock.calls[0]?.[2].query).success).toBe(true);
  });
  it('starts the day at local midnight in the session zone, not UTC', async () => {
    // 23:30 on 29 Nov in Pacific (UTC-8) is already 30 Nov in UTC.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 30, 7, 30) });
    get.mockResolvedValue({ items: [], nextCursor: null });
    await view();
    await screen.findByText('None today');
    expect(get.mock.calls[0]?.[2].query.from).toBe(Date.UTC(2026, 10, 29, 8));
  });
  it('shows the failed state, not an empty line, when the query fails', async () => {
    get.mockRejectedValue(new Error('boom'));
    await view();
    await waitFor(() => expect(screen.queryByText('Loading')).toBeNull());
    expect(screen.queryByText('None today')).toBeNull();
    expect(screen.getByRole('button', { name: /retry|try again/i })).toBeInTheDocument();
  });
  it('shows an empty line', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    await view();
    expect(await screen.findByText('None today')).toBeInTheDocument();
  });
  it('signs out after a confirm', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    post.mockResolvedValue({ scannerId: 'sc1', endedAt: 1, claimsReopened: 0 });
    const user = userEvent.setup();
    await view();
    await user.click(await screen.findByRole('button', { name: 'Sign out now' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Sign out Front desk?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[0]).toBe('/api/v1/scanners/sc1/sign-out');
  });
  it('hides Sign out now without manage rights', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    await view(false);
    await screen.findByText('None today');
    expect(screen.queryByRole('button', { name: 'Sign out now' })).toBeNull();
  });
});
