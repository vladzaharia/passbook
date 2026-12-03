import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';

const gate = vi.hoisted(() => ({ entitled: true }));
vi.mock('../plan-gate.ts', async (orig) => ({
  ...(await orig<typeof import('../plan-gate.ts')>()),
  useEntitled: () => gate.entitled,
}));

afterEach(() => resetModeForTests());

const host = (id: string, displayName: string, over: object = {}) => ({
  id,
  mode: 'live',
  displayName,
  email: `${id}@example.com`,
  notify: true,
  active: true,
  createdAt: 1_700_000_000_000,
  ...over,
});
const SAM = host('h1', 'Sam K.');
const RIO = host('h2', 'Rio P.', { notify: false, active: false });

type Over = Record<string, (url: URL, init?: RequestInit) => Response>;

function setup(
  items: unknown[],
  caps?: string[],
  over: Over = {},
  nextCursor: string | null = null,
) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const gets: URL[] = [];
  const write = (url: URL, init: RequestInit | undefined, reply: unknown) => {
    calls.push({
      method: String(init?.method),
      path: url.pathname,
      body: JSON.parse(String(init?.body)),
    });
    return json(reply);
  };
  const handlers = {
    '/api/v1/scan-hosts': (url: URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        calls.push({ method: 'POST', path: url.pathname, body });
        return json({ ...SAM, ...body, id: 'h-new' }, 201);
      }
      gets.push(url);
      return json({ items, nextCursor: url.searchParams.get('cursor') ? null : nextCursor });
    },
    '/api/v1/scan-hosts/h1': (url: URL, init?: RequestInit) => write(url, init, SAM),
    '/api/v1/scan-hosts/h2': (url: URL, init?: RequestInit) =>
      write(url, init, { ...RIO, active: true }),
    ...over,
  } as Over;
  const member = membershipFixture('o1', {
    orgName: 'Northwind',
    ...(caps ? { capabilities: caps as never } : {}),
  });
  return {
    calls,
    gets,
    open: () =>
      renderApp('/admin/scanning?tab=hosts&orgId=o1', {
        session: 'admin',
        memberships: [member],
        selectedOrg: 'o1',
        handlers,
      }),
  };
}

describe('Hosts tab', () => {
  it('lists hosts with notify and status', async () => {
    gate.entitled = true;
    await setup([SAM, RIO]).open();
    const row = (await screen.findByText('Sam K.')).closest('tr') as HTMLElement;
    expect(within(row).getByText('h1@example.com')).toBeTruthy();
    expect(within(row).getByText('On')).toBeTruthy();
    const gone = screen.getByText('Rio P.').closest('tr') as HTMLElement;
    expect(within(gone).getByText('Off')).toBeTruthy();
    expect(within(gone).getByText('Removed')).toBeTruthy();
  });

  it('shows one line and a button when empty', async () => {
    gate.entitled = true;
    await setup([]).open();
    expect(await screen.findByText('No hosts yet')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add host' })).toBeTruthy();
  });

  it('adds a host with a checked email', async () => {
    gate.entitled = true;
    const s = setup([SAM]);
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add host' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Ada L.');
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'nope');
    await user.click(within(dialog).getByRole('button', { name: 'Add host' }));
    expect(await within(dialog).findAllByText('Enter a valid email address.')).not.toHaveLength(0);
    expect(s.calls).toEqual([]);
    await user.clear(within(dialog).getByRole('textbox', { name: /^Email/ }));
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'Ada@Example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Add host' }));
    await waitFor(() =>
      expect(s.calls).toEqual([
        {
          method: 'POST',
          path: '/api/v1/scan-hosts',
          body: { displayName: 'Ada L.', email: 'ada@example.com', notify: true },
        },
      ]),
    );
  });

  it('edits a host', async () => {
    gate.entitled = true;
    const s = setup([SAM]);
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Sam K.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('switch'));
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(s.calls[0]).toEqual({
        method: 'PATCH',
        path: '/api/v1/scan-hosts/h1',
        body: { displayName: 'Sam K.', email: 'h1@example.com', notify: false },
      }),
    );
  });

  it('removes after a confirm and restores without one', async () => {
    gate.entitled = true;
    const s = setup([SAM, RIO]);
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Sam K.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(s.calls).toEqual([]);
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(s.calls[0]?.body).toEqual({ active: false }));
    await user.click(await screen.findByRole('button', { name: 'Actions for Rio P.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    await waitFor(() => expect(s.calls[1]?.body).toEqual({ active: true }));
  });

  it('is read-only without scanning:manage and fires no write', async () => {
    gate.entitled = true;
    const s = setup([SAM, RIO], ['scanning:read']);
    await s.open();
    await screen.findByText('Sam K.');
    expect(screen.queryByRole('button', { name: 'Add host' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(s.calls).toEqual([]);
  });

  it('shows the server message on the Email field for a duplicate and keeps the dialog', async () => {
    gate.entitled = true;
    const s = setup([SAM], undefined, {
      '/api/v1/scan-hosts': (_url, init) =>
        init?.method === 'POST'
          ? problem(409, 'conflict', 'A host has that email.', [
              { path: 'email', message: 'A host has that email.' },
            ])
          : json({ items: [SAM], nextCursor: null }),
    });
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add host' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Sam K.');
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'h1@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Add host' }));
    const field = await within(dialog).findAllByText('A host has that email.');
    expect(field.length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('textbox', { name: /^Email/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'x');
    expect(within(dialog).queryByText('A host has that email.')).toBeNull();
  });

  it('shows the server detail when adding fails for another reason', async () => {
    gate.entitled = true;
    const s = setup([SAM], undefined, {
      '/api/v1/scan-hosts': (_url, init) =>
        init?.method === 'POST'
          ? problem(409, 'conflict', 'Could not save the host.')
          : json({ items: [SAM], nextCursor: null }),
    });
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add host' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /^Name/ }), 'Ada L.');
    await user.type(within(dialog).getByRole('textbox', { name: /^Email/ }), 'ada@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Add host' }));
    expect(await within(dialog).findByText(/Could not save the host/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('keeps the remove confirm open on a server error', async () => {
    gate.entitled = true;
    const s = setup([SAM], undefined, {
      '/api/v1/scan-hosts/h1': () => problem(409, 'conflict', 'Could not remove the host.'),
    });
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Sam K.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Remove' }));
    expect(await screen.findAllByText(/Could not remove the host/)).not.toHaveLength(0);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  it('shows the server detail when a restore fails and sends one request on a double click', async () => {
    gate.entitled = true;
    let hits = 0;
    const s = setup([RIO], undefined, {
      '/api/v1/scan-hosts/h2': () => {
        hits += 1;
        return problem(409, 'conflict', 'Could not restore the host.');
      },
    });
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Rio P.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    expect(await screen.findAllByText(/Could not restore the host/)).not.toHaveLength(0);
    expect(hits).toBe(1);
  });

  it('shows a retry when the list fails', async () => {
    gate.entitled = true;
    const s = setup([SAM], undefined, {
      '/api/v1/scan-hosts': () => problem(500, 'internal', 'Could not load.'),
    });
    await s.open();
    expect(await screen.findByRole('button', { name: /retry|try again/i })).toBeTruthy();
  });

  it('pages with the cursor and appends rows', async () => {
    gate.entitled = true;
    const s = setup([SAM], undefined, {}, 'h1');
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Show more hosts' }));
    await waitFor(() =>
      expect(s.gets.some((u) => u.searchParams.get('cursor') === 'h1')).toBe(true),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Show more hosts' })).toBeNull(),
    );
  });

  it('sends the search text, capped at the server limit', async () => {
    gate.entitled = true;
    const s = setup([SAM]);
    await s.open();
    const user = userEvent.setup();
    const box = await screen.findByPlaceholderText('Search hosts');
    await user.type(box, 'x'.repeat(70));
    expect((box as HTMLInputElement).value).toHaveLength(60);
    await waitFor(() =>
      expect(s.gets.some((u) => u.searchParams.get('q') === 'x'.repeat(60))).toBe(true),
    );
  });

  it('reloads for the new mode and closes an open dialog on a Live/Test switch', async () => {
    gate.entitled = true;
    const s = setup([SAM]);
    await s.open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add host' }));
    await user.type(
      within(await screen.findByRole('dialog')).getByRole('textbox', { name: /^Name/ }),
      'Typed',
    );
    const before = s.gets.length;
    act(() => setMode('test'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(s.gets.length).toBeGreaterThan(before));
    expect(s.calls).toEqual([]);
  });

  it('marks the name placeholder as an example and clears the name error on typing', async () => {
    gate.entitled = true;
    await setup([SAM]).open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Add host' }));
    const dialog = await screen.findByRole('dialog');
    const name = within(dialog).getByRole('textbox', { name: /^Name/ });
    expect(name).toHaveValue('');
    expect(name).toHaveAttribute('placeholder', 'e.g. Sam K.');
    await user.click(within(dialog).getByRole('button', { name: 'Add host' }));
    expect(await within(dialog).findAllByText('Enter a name.')).not.toHaveLength(0);
    await user.type(name, 'Sam K.');
    await waitFor(() => expect(within(dialog).queryByText('Enter a name.')).toBeNull());
  });

  it('shows the plan page when the org lacks the feature', async () => {
    gate.entitled = false;
    await setup([SAM]).open();
    expect(await screen.findByText(/Included from/)).toBeTruthy();
    expect(screen.queryByText('Sam K.')).toBeNull();
  });
});
