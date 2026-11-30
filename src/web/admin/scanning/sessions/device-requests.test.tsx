import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/web/lib/api.ts', () => ({
  api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

import { DeviceRequests } from './device-requests.tsx';

const item = (id: string, topic: string, state: string) => ({
  id,
  topic,
  state,
  raisedAt: 1_800_000_000_000,
});
const view = (canManage = true) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DeviceRequests scannerId="sc1" timeZone="America/Los_Angeles" canManage={canManage} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  get.mockReset();
  post.mockReset();
});

describe('DeviceRequests', () => {
  it('lists today for the scanner', async () => {
    get.mockResolvedValue({ items: [item('r1', 'let_in_again', 'approved')], nextCursor: null });
    view();
    expect(await screen.findByText('Let in again')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(get.mock.calls[0]?.[2].query).toMatchObject({ scannerId: 'sc1' });
    expect(typeof get.mock.calls[0]?.[2].query.from).toBe('number');
  });
  it('shows an empty line', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    view();
    expect(await screen.findByText('None today')).toBeInTheDocument();
  });
  it('signs out after a confirm', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    post.mockResolvedValue({ scannerId: 'sc1', endedAt: 1, claimsReopened: 0 });
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole('button', { name: 'Sign out now' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0]?.[0]).toBe('/api/v1/scanners/sc1/sign-out');
  });
  it('hides Sign out now without manage rights', async () => {
    get.mockResolvedValue({ items: [], nextCursor: null });
    view(false);
    await screen.findByText('None today');
    expect(screen.queryByRole('button', { name: 'Sign out now' })).toBeNull();
  });
});
