import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionQuery } from '../../lib/session.ts';
import {
  type FetchHandler,
  json,
  problem,
  renderApp,
  sessionFixture,
} from '../../lib/test-utils.tsx';

const path = '/api/v1/me/profile';
const etag = (version: string) => `"${version.repeat(43)}"`;
function profile(name: string | null, version = 'A') {
  return {
    state: 'ready',
    etag: etag(version),
    fields: {
      preferredName: name,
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
    preferredNameChangedAt: name || version !== 'A' ? 1234 : null,
  };
}

afterEach(() => vi.unstubAllGlobals());
const button = (name: string) => screen.findByRole('button', { name });
async function mount(
  read: FetchHandler,
  history?: FetchHandler,
  amr: 'oidc' | 'magic_link' = 'oidc',
) {
  const user = userEvent.setup();
  const app = await renderApp('/account', {
    amr,
    handlers: {
      [path]: read,
      [`${path}/history`]: history ?? (() => json({ items: [] })),
      '/api/v1/me/emails': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/sessions': () => json({ items: [], nextCursor: null }),
    },
  });
  const show = await button('Show personal details');
  return { ...app, user, show };
}

describe('Personal details in Account', () => {
  it('asks for explicit adoption, saves against the displayed revision, re-reads and removes', async () => {
    const changes: RequestInit[] = [];
    let view = profile(null);
    const read = vi.fn((_: URL, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        changes.push(init);
        view = profile(
          JSON.parse(String(init.body)).preferredName,
          changes.length === 1 ? 'B' : 'C',
        );
        return json({ etag: view.etag });
      }
      return json(view);
    });
    const { user, show } = await mount(read);
    expect(read).not.toHaveBeenCalled();
    await user.click(show);
    await user.click(await button('Add preferred name'));
    const form = within(await screen.findByRole('dialog', { name: 'Add preferred name' }));
    expect(form.getByRole('textbox')).toHaveValue('');
    await user.click(form.getByRole('button', { name: 'Use Test User' }));
    expect(form.getByRole('textbox')).toHaveValue('Test User');
    expect(changes).toHaveLength(0);
    await user.click(form.getByRole('button', { name: 'Save name' }));
    expect(await button('History')).toBeInTheDocument();
    const first = new Headers(changes[0]?.headers);
    expect(first.get('x-passbook-account')).toBe('u1');
    expect(first.get('if-match')).toBe(etag('A'));
    expect(first.get('idempotency-key')).toBeTruthy();
    expect(JSON.parse(String(changes[0]?.body))).toEqual({ preferredName: 'Test User' });
    await user.click(await button('Remove preferred name'));
    await user.click(await button('Remove name'));
    expect(await button('Add preferred name')).toBeInTheDocument();
    expect(JSON.parse(String(changes[1]?.body))).toEqual({ preferredName: null });
    expect(new Headers(changes[1]?.headers).get('if-match')).toBe(etag('B'));
  });
  it('loads private history only on demand and clears it on collapse', async () => {
    const history = vi.fn((url: URL) =>
      json({
        items: [
          { revision: 2, changedAt: 2000, value: url.searchParams.get('field') },
          { revision: 1, changedAt: 1000, value: 'Former value' },
        ],
      }),
    );
    const { user, show, queryClient } = await mount(() => json(profile('Current value')), history);
    await user.click(show);
    await screen.findByText('Current value');
    expect(history).not.toHaveBeenCalled();
    await user.click(await button('History'));
    expect(await screen.findByText('Former value')).toBeInTheDocument();
    expect(history.mock.calls[0]?.[0].searchParams.get('field')).toBe('preferred_name');
    await user.keyboard('{Escape}');
    await user.click(await button('Hide personal details'));
    expect(screen.queryByText('Current value')).toBeNull();
    expect(screen.queryByText('Former value')).toBeNull();
    expect(JSON.stringify(queryClient.getQueriesData({}))).not.toContain('Current value');
  });
  it('drops an in-flight response after switching accounts', async () => {
    let finish!: (reply: Response) => void;
    const reading = new Promise<Response>((done) => {
      finish = done;
    });
    const read = vi.fn(() => reading);
    const { user, queryClient, show } = await mount(read);
    await user.click(show);
    await waitFor(() => expect(read).toHaveBeenCalled());
    const next = sessionFixture('user');
    if (!next.authenticated) throw new Error('Missing authenticated fixture');
    next.user.id = 'u2';
    act(() => {
      queryClient.setQueryData(sessionQuery.queryKey, next);
    });
    await button('Show personal details');
    await act(async () => {
      finish(json(profile('Never displayed')));
      await reading;
    });
    expect(screen.queryByText('Never displayed')).toBeNull();
    expect(queryClient.getQueryData(sessionQuery.queryKey)).toMatchObject({ user: { id: 'u2' } });
  });
  it('refreshes the other device’s edit instead of replaying a stale patch', async () => {
    let conflict = false;
    const { user, show } = await mount((_, init) => {
      if (init?.method === 'PATCH') {
        conflict = true;
        return problem(412, 'PROFILE_CHANGED', 'Changed elsewhere.');
      }
      return json(conflict ? profile('Another edit', 'B') : profile(null));
    });
    await user.click(show);
    await user.click(await button('Add preferred name'));
    await user.type(await screen.findByRole('textbox', { name: 'Preferred name' }), 'My name');
    await user.click(await button('Save name'));
    expect(await screen.findByText('Another edit')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Preferred name' })).toBeNull();
  });
  it('lets a magic-link holder choose a stronger sign-in', async () => {
    const { user, show } = await mount(
      () => json({ state: 'setup', signInUrl: '/auth/oidc/start?next=/account' }),
      undefined,
      'magic_link',
    );
    await user.click(show);
    expect(await screen.findByRole('link', { name: 'Sign in with Polaris ID' })).toHaveAttribute(
      'href',
      '/auth/oidc/start?next=/account',
    );
    expect(screen.queryByRole('button', { name: 'Add preferred name' })).toBeNull();
  });
});
