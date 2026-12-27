import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { sessionFixture } from '../../lib/test-utils.tsx';
import { ProfilePrivacyActions } from './profile-privacy.tsx';

const save = vi.hoisted(() => vi.fn());
vi.mock('../../lib/save-file.ts', () => ({ saveBlob: save }));
const path = '/api/v1/me/data-requests/profile';
const etag = `"${'A'.repeat(43)}"`;
const inactive = `"${'B'.repeat(43)}"`;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function mount() {
  const client = new QueryClient();
  const session = sessionFixture('user');
  if (!session.authenticated) throw new Error('Missing session');
  client.setQueryData(sessionQuery.queryKey, session);
  render(
    <QueryClientProvider client={client}>
      <ProfilePrivacyActions />
    </QueryClientProvider>,
  );
  return { client, session };
}

it('downloads only a current owner export and keeps the values outside the query cache', async () => {
  const read = vi.fn(async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get('x-passbook-account')).toBe('u1');
    if (url === path) return Response.json({ status: 'active', etag });
    return Response.json({
      profile: {
        state: 'ready',
        etag,
        preferredNameChangedAt: null,
        fields: {
          preferredName: null,
          fullName: null,
          birthDate: null,
          email: null,
          address: null,
          mailingAddress: null,
        },
        verification: {
          birthDateLocked: false,
          birthDateSource: null,
          verifiedUntil: null,
          emailChoices: [],
        },
      },
      preferredNames: { items: [] },
      portraits: { etag, items: [] },
      sharing: [],
    });
  });
  vi.stubGlobal('fetch', read);
  const { client } = mount();
  expect(read).not.toHaveBeenCalled();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Manage profile' }));
  await user.click(await screen.findByRole('button', { name: 'Export profile' }));
  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.any(Blob), 'profile.json'));
  expect(client.getQueryCache().getAll()).toHaveLength(1);
  await act(async () => {
    client.setQueryData(sessionQuery.queryKey, sessionFixture('anon'));
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Export profile' })).toBeNull());
});

it('requires a second confirmation and sends the current owner and exact ETag', async () => {
  const put = vi.fn();
  vi.stubGlobal('location', { ...location, reload: vi.fn() });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        put(JSON.parse(String(init.body)), new Headers(init.headers).get('if-match'));
        return Response.json({ status: 'erased', etag: inactive });
      }
      return Response.json({ status: 'suspended', etag });
    }),
  );
  mount();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Manage profile' }));
  await user.click(await screen.findByRole('button', { name: 'Erase profile' }));
  expect(put).not.toHaveBeenCalled();
  const dialog = screen.getByRole('alertdialog');
  await user.click(within(dialog).getByRole('button', { name: 'Erase profile' }));
  await waitFor(() =>
    expect(put).toHaveBeenCalledWith({ status: 'erased', expectedUserId: 'u1' }, etag),
  );
  expect(screen.queryByRole('button', { name: 'Export profile' })).toBeNull();
  expect(await screen.findByText('Erased')).toBeVisible();
});

it('does not expose privacy controls to an email-only sign-in', async () => {
  const { client } = mount();
  await act(async () => {
    client.setQueryData(sessionQuery.queryKey, sessionFixture('user', 'magic_link'));
  });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Manage profile' })).toBeNull());
});
