import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import { type FetchHandler, json, renderApp, sessionFixture } from '../../lib/test-utils.tsx';

const path = '/api/v1/me/profile';
const etag = `"${'A'.repeat(43)}"`;
function session(profileEditing: boolean) {
  const owner = sessionFixture('user');
  if (!owner.authenticated) throw new Error('Missing authenticated fixture');
  return { ...owner, profileEditing };
}

afterEach(() => vi.unstubAllGlobals());

async function mount(editing: boolean, handlers: Record<string, FetchHandler> = {}) {
  const user = userEvent.setup();
  const changes: unknown[] = [];
  const read = vi.fn((_: URL, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      changes.push(JSON.parse(String(init.body)));
      return json({ etag });
    }
    return json({
      state: 'ready',
      etag,
      fields: {
        preferredName: 'Current name',
        fullName: changes.length ? null : 'Full name value',
        birthDate: null,
        email: null,
        address: null,
        mailingAddress: null,
      },
      verification: {
        birthDateLocked: true,
        birthDateSource: null,
        verifiedUntil: null,
        emailChoices: ['verified@example.test'],
      },
      preferredNameChangedAt: 1234,
    });
  });
  const { queryClient } = await renderApp('/account', {
    handlers: {
      '/api/v1/session': () => json(session(editing)),
      [path]: read,
      [`${path}/corrections`]: () => json({ request: null, etag }),
      '/api/v1/me/emails': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/sessions': () => json({ items: [], nextCursor: null }),
      ...handlers,
    },
  });
  const show = await screen.findByRole('button', { name: 'Show personal details' });
  expect(read).not.toHaveBeenCalled();
  await user.click(show);
  await screen.findByText('Current name');
  return { user, queryClient, changes, read };
}

it('keeps history, removal and locked date review available without offering new values', async () => {
  const { user, changes } = await mount(false);
  expect(screen.queryByRole('button', { name: /^(Add|Edit) / })).toBeNull();
  expect(screen.getByRole('button', { name: 'History' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove preferred name' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Remove full name' }));
  const confirm = await screen.findByRole('alertdialog');
  await user.click(within(confirm).getByRole('button', { name: 'Remove full name' }));
  await waitFor(() => expect(changes).toEqual([{ fullName: null }]));
  const review = await screen.findByRole('button', { name: 'Review date of birth' });
  expect(screen.queryByRole('button', { name: 'Remove full name' })).toBeNull();
  await user.click(review);
  expect(await screen.findByRole('button', { name: 'Request correction' })).toBeInTheDocument();
});

it('closes open editors and clears displayed details when editing is disabled', async () => {
  const { user, queryClient, read } = await mount(true);
  await user.click(screen.getByRole('button', { name: 'Edit preferred name' }));
  await screen.findByRole('dialog', { name: 'Edit preferred name' });
  act(() => {
    queryClient.setQueryData(sessionQuery.queryKey, session(false));
  });
  const show = await screen.findByRole('button', { name: 'Show personal details' });
  expect(screen.queryByRole('dialog', { name: 'Edit preferred name' })).toBeNull();
  expect(screen.queryByText('Current name')).toBeNull();
  expect(read).toHaveBeenCalledOnce();
  await user.click(show);
  expect(await screen.findByRole('button', { name: 'Remove preferred name' })).toBeInTheDocument();
});

const documentCase = {
  caseId: 'case-b',
  fields: ['full_name'],
  createdAt: 1760000000000,
  expiresAt: 1760500000000,
};

it('withdraws the exact case even after a dispute or leaving private editing', async () => {
  const cancel = vi.fn(() => json({ ...documentCase, state: 'cancelled' }));
  const { user } = await mount(false, {
    [`${path}/corrections`]: () => json({ etag, request: { ...documentCase, state: 'disputed' } }),
    [`${path}/corrections/case-b/cancel`]: cancel,
  });
  await user.click(screen.getByRole('button', { name: 'Review ID request' }));
  await screen.findByText('Second review');
  await user.click(screen.getByRole('button', { name: 'Withdraw request' }));
  const confirm = await screen.findByRole('alertdialog');
  expect(cancel).not.toHaveBeenCalled();
  await user.click(within(confirm).getByRole('button', { name: 'Withdraw request' }));
  await waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
});

it('re-reads the profile on approval, then stops refreshing a closed request', async () => {
  let approved = false;
  const lookup = vi.fn(() =>
    json({
      etag: approved ? `"${'B'.repeat(43)}"` : etag,
      request: { ...documentCase, state: approved ? 'approved' : 'pending' },
    }),
  );
  const { user, read, queryClient } = await mount(true, {
    [`${path}/corrections`]: lookup,
  });
  await user.click(screen.getByRole('button', { name: 'Update from ID' }));
  await screen.findByText('Pending review');
  expect(read).toHaveBeenCalledOnce();
  approved = true;
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  await screen.findByText('Current name');
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(
    JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    ),
  ).not.toContain('case-b');
});
