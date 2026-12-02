import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';

const gate = vi.hoisted(() => ({ entitled: true }));
vi.mock('../plan-gate.ts', async (orig) => ({
  ...(await orig<typeof import('../plan-gate.ts')>()),
  useEntitled: () => gate.entitled,
}));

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

function setup(items: unknown[], caps?: string[]) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const handlers = {
    '/api/v1/scan-hosts': (url: URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        calls.push({ method: 'POST', path: url.pathname, body });
        return json({ ...SAM, ...body, id: 'h-new' }, 201);
      }
      return json({ items, nextCursor: null });
    },
    '/api/v1/scan-hosts/h1': (url: URL, init?: RequestInit) => {
      calls.push({
        method: String(init?.method),
        path: url.pathname,
        body: JSON.parse(String(init?.body)),
      });
      return json(SAM);
    },
    '/api/v1/scan-hosts/h2': (url: URL, init?: RequestInit) => {
      calls.push({
        method: String(init?.method),
        path: url.pathname,
        body: JSON.parse(String(init?.body)),
      });
      return json({ ...RIO, active: true });
    },
  } as Record<string, (url: URL, init?: RequestInit) => Response>;
  const member = membershipFixture('o1', {
    orgName: 'Northwind',
    ...(caps ? { capabilities: caps as never } : {}),
  });
  return {
    calls,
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

  it('is read-only without scanning:manage', async () => {
    gate.entitled = true;
    await setup([SAM], ['scanning:read']).open();
    await screen.findByText('Sam K.');
    expect(screen.queryByRole('button', { name: 'Add host' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Actions for Sam K.' })).toBeNull();
  });

  it('shows the plan page when the org lacks the feature', async () => {
    gate.entitled = false;
    await setup([SAM]).open();
    expect(await screen.findByText(/Included from/)).toBeTruthy();
    expect(screen.queryByText('Sam K.')).toBeNull();
  });
});
