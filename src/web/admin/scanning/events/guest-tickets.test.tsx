import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import '@/web/lib/test-utils.tsx';
import { GuestTickets } from './guest-tickets.tsx';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/web/lib/api.ts', () => ({
  api: { get: (...args: unknown[]) => get(...args), post: (...args: unknown[]) => post(...args) },
}));
const choice = { passId: 'pass-12345678', ownerGeneration: 2, assigned: false };
const page = { items: [choice], nextCursor: null, eventRevision: 8 };
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GuestTickets eventId="session" />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  return {
    user,
    client,
    choose: async () => {
      await user.click(await screen.findByRole('combobox', { name: 'Guest pass' }));
      await user.click(await screen.findByRole('option', { name: 'Pass 12345678' }));
    },
  };
}

beforeEach(() => {
  get.mockReset().mockResolvedValue(page);
  post.mockReset();
});

it('uses the current event and owner generation to assign exactly one guest ticket', async () => {
  post.mockImplementation(() => {
    const assigned = { ...choice, assigned: true };
    get.mockResolvedValue({ ...page, items: [assigned] });
    return assigned;
  });
  const { user, choose } = show();
  await choose();
  await user.click(screen.getByRole('button', { name: 'Assign guest ticket' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Ticket assigned');
  expect(post).toHaveBeenCalledWith(
    '/api/v1/scan-events/session/guest-tickets',
    expect.anything(),
    {
      passId: choice.passId,
      ownerGeneration: 2,
      eventRevision: 8,
    },
  );
  expect(screen.queryByRole('button', { name: 'Assign guest ticket' })).toBeNull();
});

it('clears a stale choice upon transfer', async () => {
  const { client, choose } = show();
  await choose();
  get.mockResolvedValue({ ...page, items: [{ ...choice, ownerGeneration: 3 }] });
  await client.invalidateQueries();
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Assign guest ticket' })).toBeDisabled(),
  );
  expect(post).not.toHaveBeenCalled();
});

it('pages through eligible passes and handles an empty result', async () => {
  get
    .mockResolvedValueOnce({ ...page, nextCursor: choice.passId })
    .mockResolvedValueOnce({ ...page, items: [] });
  const { user } = show();
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  expect(await screen.findByText('No eligible passes.')).toBeVisible();
  expect(get.mock.calls.at(-1)?.[2].query.cursor).toBe(choice.passId);
  expect(post).not.toHaveBeenCalled();
});

it('reports a refused assignment without showing an assigned ticket', async () => {
  post.mockRejectedValueOnce(new Error('Ticket changed'));
  const { user, choose } = show();
  await choose();
  await user.click(screen.getByRole('button', { name: 'Assign guest ticket' }));
  expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByRole('status')).toBeNull();
});

it('distinguishes guest passes with identical short numbers', async () => {
  const other = { ...choice, passId: 'other-12345678' };
  get.mockResolvedValue({ ...page, items: [choice, other] });
  const { user } = show();
  await user.click(await screen.findByRole('combobox', { name: 'Guest pass' }));
  expect(screen.getByRole('option', { name: 'Pass pass-12345678' })).toBeVisible();
  await user.click(screen.getByRole('option', { name: 'Pass other-12345678' }));
  expect(screen.getByRole('combobox', { name: 'Guest pass' })).toHaveTextContent('other-12345678');
});
