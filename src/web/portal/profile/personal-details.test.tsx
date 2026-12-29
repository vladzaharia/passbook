import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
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
  extra: Record<string, FetchHandler> = {},
) {
  const user = userEvent.setup();
  const app = await renderApp('/account', {
    amr,
    handlers: {
      '/api/v1/session': () => json({ ...sessionFixture('user', amr), profileEditing: true }),
      [path]: read,
      ...extra,
      [`${path}/history`]: history ?? (() => json({ items: [] })),
      '/api/v1/me/emails': () => json({ items: [], nextCursor: null }),
      '/api/v1/me/sessions': () => json({ items: [], nextCursor: null }),
    },
  });
  const show = await button('Show personal details');
  return { ...app, user, show };
}

describe('Personal details in Account', () => {
  it('hides personal details when profileEditing is unset', async () => {
    const read = vi.fn(() => json(profile('Private name')));
    await renderApp('/account', {
      handlers: {
        '/api/v1/session': () => json(sessionFixture('user')),
        [path]: read,
      },
    });
    await screen.findByRole('heading', { name: 'Account' });
    expect(screen.queryByText('Personal details')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show personal details' })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('offers personal details only on demand when editing is enabled', async () => {
    const read = vi.fn(() => json(profile('Private name')));
    const { user, show } = await mount(read);
    expect(read).not.toHaveBeenCalled();
    await user.click(show);
    expect(await screen.findByText('Private name')).toBeInTheDocument();
  });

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
    next.profileEditing = true;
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
describe('Profile contact and dates', () => {
  it('confirms a first date and requires a correction even after removal', async () => {
    const writes: unknown[] = [];
    const { user, show } = await mount(
      (_, init) => {
        if (init?.method === 'PATCH') {
          writes.push(JSON.parse(String(init.body)));
          return json({ etag: etag('B') });
        }
        const active = profile(null);
        return json({
          ...active,
          fields: { ...active.fields, birthDate: writes.length === 1 ? '1999-04-04' : null },
          verification: { ...active.verification, birthDateLocked: writes.length > 0 },
        });
      },
      undefined,
      'oidc',
      { [`${path}/corrections`]: () => json({ request: null, etag: etag('A') }) },
    );
    await user.click(show);
    await user.click(await button('Add date of birth'));
    fireEvent.change(await screen.findByLabelText('Date of birth'), {
      target: { value: '1999-04-04' },
    });
    await user.click(await button('Review date'));
    const confirm = await screen.findByRole('alertdialog');
    expect(writes).toHaveLength(0);
    expect(confirm).toHaveTextContent('An administrator must verify');
    await user.click(await button('Set date of birth'));
    await user.click(await button('Review date of birth'));
    await user.click(await button('Remove'));
    await user.click(await button('Remove date of birth'));
    await user.click(await button('Review date of birth'));
    expect(await button('Request correction')).toBeInTheDocument();
    expect(writes).toEqual([{ birthDate: '1999-04-04' }, { birthDate: null }]);
  });
  it('submits a private proposal only on demand and withdraws by case', async () => {
    const active = profile(null);
    const item = {
      caseId: 'case-v',
      state: 'pending',
      createdAt: 1760000000000,
      expiresAt: 1760500000000,
    };
    const call = vi.fn((_: URL, init?: RequestInit) =>
      json(init?.method === 'POST' ? item : { request: null, etag: etag('A') }),
    );
    const withdraw = vi.fn(() => json({ ...item, state: 'cancelled' }));
    const { user, show, queryClient } = await mount(
      () => json({ ...active, verification: { ...active.verification, birthDateLocked: true } }),
      undefined,
      'oidc',
      {
        [`${path}/corrections`]: call,
        [`${path}/corrections/case-v/cancel`]: withdraw,
      },
    );
    await user.click(show);
    const review = await button('Review date of birth');
    expect(call).not.toHaveBeenCalled();
    await user.click(review);
    fireEvent.change(await screen.findByLabelText('Correct date of birth'), {
      target: { value: '2004-02-29' },
    });
    await user.click(await button('Request correction'));
    await screen.findByText('Pending review');
    const init = call.mock.calls[1]?.[1];
    const headers = new Headers(init?.headers);
    expect(headers.get('if-match')).toBe(etag('A'));
    expect(headers.get('x-passbook-account')).toBe('u1');
    expect(headers.get('idempotency-key')).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({ birthDate: '2004-02-29' });
    expect(JSON.stringify(queryClient.getQueriesData({}))).not.toContain('2004-02-29');
    await user.click(await button('Withdraw request'));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Withdraw request',
      }),
    );
    await waitFor(() => expect(withdraw).toHaveBeenCalledOnce());
  });
  it('keeps address slots distinct and rejects a missing country code', async () => {
    const active = profile(null);
    const writes: unknown[] = [];
    const { user, show } = await mount((_, init) => {
      if (init?.method === 'PATCH') {
        writes.push(JSON.parse(String(init.body)));
        return json({ etag: etag('B') });
      }
      return json(active);
    });
    await user.click(show);
    await user.click(await button('Add mailing address'));
    await user.type(await screen.findByLabelText('Street address'), '1 Palm Street');
    await user.type(screen.getByLabelText('City'), 'Seattle');
    await user.click(await button('Save address'));
    expect(await screen.findByText('Enter a two-letter code.')).toBeInTheDocument();
    expect(writes).toHaveLength(0);
    await user.type(screen.getByLabelText('Country code'), 'us');
    await user.click(await button('Save address'));
    await waitFor(() =>
      expect(writes).toEqual([
        { mailingAddress: { line1: '1 Palm Street', city: 'Seattle', country: 'US' } },
      ]),
    );
  });
  it('offers only verified endpoints', async () => {
    const active = profile(null);
    const { user, show } = await mount(() =>
      json({
        ...active,
        verification: { ...active.verification, emailChoices: ['verified@example.test'] },
      }),
    );
    await user.click(show);
    await user.click(await button('Add contact email'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.queryByRole('textbox')).toBeNull();
    await user.click(dialog.getByRole('combobox'));
    expect(
      await screen.findByRole('option', { name: 'verified@example.test' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });
});
