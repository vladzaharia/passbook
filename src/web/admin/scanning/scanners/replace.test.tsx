import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { pairingFixture, scannerFixture as s } from '../test-fixtures.ts';

const northwind = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
const empty = () => json({ items: [], nextCursor: null });
const base = { '/api/v1/scan-events': empty, '/api/v1/templates': empty };

interface Call {
  method: string;
  path: string;
  query: string;
  body: Record<string, unknown> | undefined;
}

/** A server that records each write and answers the create, pairing and revoke calls. */
function server(opts: { old?: Partial<ReturnType<typeof s>>; pairing?: () => Response } = {}) {
  const calls: Call[] = [];
  const note = (url: URL, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') return method;
    calls.push({
      method,
      path: url.pathname,
      query: url.search,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return method;
  };
  const handlers = {
    ...base,
    '/api/v1/scan-setups/s1': () => json(s(opts.old)),
    '/api/v1/scan-setups': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json({
        ...s({ id: 'n1', name: 'Front door (new)', status: 'not_paired' }),
        pairing: null,
      });
    },
    '/api/v1/scan-setups/n1': (url: URL, init?: RequestInit) => {
      note(url, init);
      return new Response(null, { status: 204 });
    },
    '/api/v1/scanners/n1/pairing': (url: URL, init?: RequestInit) =>
      note(url, init) === 'GET'
        ? json({ state: 'waiting', device: null })
        : (opts.pairing?.() ?? json(pairingFixture())),
    '/api/v1/scanners/n1/revoke': (url: URL, init?: RequestInit) => {
      note(url, init);
      return json(s({ id: 'n1', status: 'revoked' }));
    },
    '/api/v1/scanners/s1/pairing': (url: URL, init?: RequestInit) =>
      note(url, init) === 'GET' ? json({ state: 'waiting', device: null }) : json(pairingFixture()),
  };
  return { calls, handlers };
}

const open = async (srv: ReturnType<typeof server>) => {
  await renderApp('/admin/scanning/scanners/s1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers: srv.handlers,
  });
};

afterEach(() => resetModeForTests());

describe('Replace and Restore', () => {
  it('offers Replace for a paired device and nothing else of the kind', async () => {
    const srv = server();
    await open(srv);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    expect(await screen.findByRole('menuitem', { name: 'Replace device' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore' })).toBeNull();
  });

  it.each([
    ['not_paired', { status: 'not_paired' as const }],
    ['a terminal', { kind: 'terminal' as const }],
    ['an admin session', { adminSession: true }],
  ])('hides Replace for %s', async (_n, old) => {
    const srv = server({ old });
    await open(srv);
    await screen.findByRole('button', { name: 'More' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    await screen.findByRole('menuitem', { name: 'Revoke' });
    expect(screen.queryByRole('menuitem', { name: 'Replace device' })).toBeNull();
  });

  it('offers Restore, not Replace, for a removed device', async () => {
    const srv = server({ old: { status: 'revoked' } });
    await open(srv);
    expect(await screen.findByRole('button', { name: 'Restore' })).toBeInTheDocument();
  });

  it('copies the device, mints a code that replaces it, and shows the face', async () => {
    const srv = server();
    await open(srv);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replace device' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Replace Front door' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Front door is removed when the new device pairs.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const create = srv.calls.find((c) => c.path === '/api/v1/scan-setups');
    expect(create?.body).toMatchObject({
      orgId: 'o1',
      name: 'Front door (new)',
      kind: 'device',
      accepts: { templateIds: ['t1'] },
    });
    expect(create?.body).not.toHaveProperty('id');
    const mint = srv.calls.find((c) => c.path === '/api/v1/scanners/n1/pairing');
    expect(mint?.body).toEqual({ replaces: 's1' });
    expect(mint?.query).toBe('');
  });

  it('sends one request on a double click', async () => {
    const srv = server();
    await open(srv);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replace device' }));
    const go = await screen.findByRole('button', { name: 'Replace' });
    await user.dblClick(go);
    await screen.findByText('K7QH2');
    expect(srv.calls.filter((c) => c.path === '/api/v1/scan-setups')).toHaveLength(1);
    expect(srv.calls.filter((c) => c.path === '/api/v1/scanners/n1/pairing')).toHaveLength(1);
  });

  it('removes the new row when the dialog closes before it pairs', async () => {
    const srv = server();
    await open(srv);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replace device' }));
    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    await screen.findByText('K7QH2');
    await user.click(screen.getByRole('button', { name: /^(Close|Done|Cancel)/ }));
    await waitFor(() =>
      expect(srv.calls.some((c) => c.path === '/api/v1/scanners/n1/revoke')).toBe(true),
    );
    expect(srv.calls.some((c) => c.path === '/api/v1/scanners/s1/revoke')).toBe(false);
  });

  it('falls back to Restore when the device turns out to be removed', async () => {
    const srv = server({
      pairing: () => problem(404, 'SCANNER_NOT_FOUND', 'Scanner not found'),
    });
    await open(srv);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Replace device' }));
    await user.click(await screen.findByRole('button', { name: 'Replace' }));
    expect(
      await screen.findByRole('alertdialog', { name: 'Restore Front door' }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(srv.calls.some((c) => c.path === '/api/v1/scanners/n1/revoke')).toBe(true),
    );
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const restore = srv.calls.find((c) => c.path === '/api/v1/scanners/s1/pairing');
    expect(restore?.query).toBe('?restore=true');
    expect(restore?.body).toBeUndefined();
  });

  it('restores a removed device with restore=true', async () => {
    const srv = server({ old: { status: 'revoked' } });
    await open(srv);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Restore' }));
    expect(await screen.findByText('K7QH2')).toBeInTheDocument();
    const mint = srv.calls.find((c) => c.path === '/api/v1/scanners/s1/pairing');
    expect(mint?.query).toBe('?restore=true');
  });
});
