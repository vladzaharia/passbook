import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/web/lib/test-utils.tsx';
import { eventBody, eventDraft, eventErrors } from './event-draft.ts';
import { GuestAllowances } from './guest-allowances.tsx';

const get = vi.fn();
const post = vi.fn();
vi.mock('@/web/lib/api.ts', () => ({
  api: { get: (...args: unknown[]) => get(...args), post: (...args: unknown[]) => post(...args) },
}));
const row = { passId: 'p-12345678', ownerGeneration: 4, title: 'Winter', allowance: null };
const page = { items: [row], nextCursor: null, eventRevision: 7, arrivals: 150 };
const allowance = { id: 'family', passId: row.passId, included: 2, remaining: 2 };
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GuestAllowances eventId="skate" />
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  return {
    client,
    user,
    choose: async (name: string, option: RegExp) => {
      await user.click(await screen.findByRole('combobox', { name }));
      await user.click(await screen.findByRole('option', { name: option }));
    },
  };
}

describe('Member and guests', () => {
  beforeEach(() => {
    get.mockReset().mockResolvedValue(page);
    post.mockReset();
  });
  it('requires a bounded arrival count and enables both counters only while selected', () => {
    const zone = 'UTC';
    const draft = { ...eventDraft(), capacity: '50', arrivals: '150' };
    expect(eventBody(draft, 'o1', zone)).toMatchObject({
      capacity: 50,
      reentry: false,
      hardLimit: true,
      unitAdmission: { arrivals: 150 },
    });
    expect(eventBody({ ...draft, reentry: true }, 'o1', zone)).toMatchObject({ reentry: true });
    expect(eventErrors({ ...draft, arrivals: '0' }, zone).limits).toBeDefined();
    expect(eventErrors({ ...draft, capacity: '' }, zone).limits).toBeDefined();
    const original = eventBody({ ...draft, arrivals: null }, 'o1', zone);
    expect(original).toMatchObject({ reentry: false, hardLimit: false });
    expect(original).not.toHaveProperty('unitAdmission');
  });
  it('issues included guests for one selected membership and shows remaining uses', async () => {
    post.mockImplementation(() => {
      get.mockResolvedValue({ ...page, items: [{ ...row, allowance }] });
      return allowance;
    });
    const { user, choose } = show();
    await choose('Membership', /Winter/);
    await choose('Included guests', /2 guests/);
    await user.click(screen.getByRole('button', { name: 'Include 2 guests' }));
    expect(await screen.findByRole('status')).toHaveTextContent('2 of 2 guests remaining');
    expect(post).toHaveBeenCalledWith(
      '/api/v1/scan-events/skate/guest-allowances',
      expect.anything(),
      { passId: row.passId, ownerGeneration: 4, eventRevision: 7, included: 2 },
    );
    expect(screen.queryByRole('button', { name: 'Include 2 guests' })).toBeNull();
  });
  it('requires explicit opt-in for ticket-only guests and shows the saved setting', async () => {
    const ticketsOnly = { ...allowance, included: 0, remaining: 0 };
    post.mockImplementation(() => {
      get.mockResolvedValue({ ...page, items: [{ ...row, allowance: ticketsOnly }] });
      return ticketsOnly;
    });
    const { user, choose } = show();
    await choose('Membership', /Winter/);
    await choose('Included guests', /Tickets only/);
    expect(post).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Require guest tickets' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Guest tickets required');
    expect(post).toHaveBeenCalledWith(
      '/api/v1/scan-events/skate/guest-allowances',
      expect.anything(),
      { passId: row.passId, ownerGeneration: 4, eventRevision: 7, included: 0 },
    );
    expect(screen.queryByRole('button', { name: 'Require guest tickets' })).toBeNull();
  });
  it('never applies a previous choice to another owner generation', async () => {
    const { client, choose } = show();
    await choose('Membership', /Winter/);
    expect(screen.getByRole('button', { name: 'Include 1 guest' })).toBeEnabled();
    get.mockResolvedValue({ ...page, items: [{ ...row, ownerGeneration: 5 }] });
    await client.invalidateQueries();
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Include 1 guest' })).toBeNull(),
    );
    expect(post).not.toHaveBeenCalled();
  });
  it('pages past the first memberships and never offers replenishment', async () => {
    get.mockResolvedValueOnce({ ...page, nextCursor: row.passId }).mockResolvedValue({
      ...page,
      items: [
        {
          ...row,
          passId: 'p-new',
          title: 'Adult',
          allowance: { ...allowance, passId: 'p-new', remaining: 0 },
        },
      ],
    });
    const { user, choose } = show();
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await choose('Membership', /Adult/);
    expect(await screen.findByRole('status')).toHaveTextContent('0 of 2 guests remaining');
    expect(get.mock.calls.at(-1)?.[2].query.cursor).toBe(row.passId);
    expect(screen.queryByRole('button', { name: 'Include 1 guest' })).toBeNull();
  });
});

it('keeps similarly named memberships distinct in the allowance selector', async () => {
  const other = { ...row, passId: 'other-12345678' };
  get.mockResolvedValue({ ...page, items: [row, other] });
  const { choose } = show();
  await choose('Membership', /other-12345678/);
  expect(screen.getByRole('combobox', { name: 'Membership' })).toHaveTextContent('other-12345678');
});
