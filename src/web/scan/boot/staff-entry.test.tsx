import { QueryClient } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInMethod } from '@/shared/spaces.ts';
import type { OrgMembership } from '../../../shared/contracts/org-membership.ts';
import type { StaffAccess } from '../../../shared/contracts/scan-staff-access.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { json, problem, sessionFixture, stubFetch } from '../../lib/test-utils.tsx';
import { ScanApp } from '../scan-app.tsx';
import { suppressStaffAutoStart } from './staff-join.ts';

const O1 = '01900000-0000-7000-8000-0000000000a1';
const S1 = '01900000-0000-7000-8000-0000000000b1';
const S2 = '01900000-0000-7000-8000-0000000000b2';
const ST = '01900000-0000-7000-8000-0000000000c1';
const ev = (id: string, name: string) => ({ id, name, mode: 'live' as const, timeZone: 'UTC' });
const linked = (...sessions: ReturnType<typeof ev>[]): StaffAccess => ({
  orgs: [{ orgId: O1, orgName: 'Henry', staffId: ST, sessions }],
});

const manager: OrgMembership = {
  id: 'membership-o1',
  orgId: 'o1',
  orgName: 'Northwind',
  orgSlug: 'northwind',
  personal: false,
  userId: 'u1',
  roles: ['org_admin'],
  capabilities: ['scanning:read', 'scanning:manage'],
  createdAt: 1,
  revokedAt: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
  sessionStorage.clear();
});

function setup({
  scanner = () => problem(401, 'SCANNER_UNAUTHENTICATED', 'Pair this scanner.'),
  access = { orgs: [] } as StaffAccess,
  accessResponse,
  memberships = () => json({ items: [] }),
  amr = 'oidc' as SignInMethod,
  join = () => problem(409, 'SCANNING_SESSION_PAUSED', 'Paused.'),
}: {
  scanner?: () => Response;
  access?: StaffAccess;
  accessResponse?: () => Response;
  memberships?: () => Response | Promise<Response>;
  amr?: SignInMethod;
  join?: () => Response;
} = {}) {
  history.replaceState(null, '', '/scan');
  const joins: unknown[] = [];
  const fetch = stubFetch({
    '/api/v1/session': () => json(sessionFixture('user', amr)),
    '/api/v1/scan/session': () => scanner(),
    '/api/v1/orgs/memberships/me': () => memberships(),
    '/api/v1/scan/me/access': () => (accessResponse ? accessResponse() : json(access)),
    '/api/v1/scanning-sessions/join-staff': (_url, init) => {
      joins.push(JSON.parse(String(init?.body)));
      return join();
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(
    <CoreProviders queryClient={client}>
      <ScanApp />
    </CoreProviders>,
  );
  return { fetch, joins, view, client };
}

describe('staff entry on /scan', () => {
  it('sends a revoked link scanner back to its events, also after a reload', async () => {
    const scanner = () => problem(401, 'SCANNER_REVOKED', 'Revoked.');
    const access = linked(ev(S1, 'Front door'), ev(S2, 'Rear door'));
    const first = setup({ scanner, access });
    expect(await screen.findByTestId('scan-staff-scope')).toBeInTheDocument();
    expect(screen.queryByText('Scanner unavailable')).toBeNull();
    first.view.unmount();
    setup({ scanner, access });
    expect(await screen.findByTestId('scan-staff-scope')).toBeInTheDocument();
  });

  it('does not rejoin by itself after the link scanner was revoked', async () => {
    const s = setup({
      scanner: () => problem(401, 'SCANNER_REVOKED', 'Revoked.'),
      access: linked(ev(S1, 'Front door')),
    });
    expect(await screen.findByTestId('scan-staff-scope')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Start' })).toBeEnabled();
    expect(s.joins).toEqual([]);
  });

  it('keeps Scanner unavailable for a removed scanner of a person with no staff link', async () => {
    setup({ scanner: () => problem(401, 'SCANNER_REVOKED', 'Revoked.') });
    expect(await screen.findByText('Scanner unavailable')).toBeInTheDocument();
    expect(screen.queryByText(/No scanning access/)).toBeNull();
  });

  it('keeps the sheet and the chosen event while memberships refetch', async () => {
    const user = userEvent.setup();
    let calls = 0;
    const s = setup({
      access: linked(ev(S1, 'Front door'), ev(S2, 'Rear door')),
      memberships: () => (++calls > 1 ? new Promise<Response>(() => {}) : json({ items: [] })),
    });
    await user.click(await screen.findByRole('combobox', { name: /Event/ }));
    await user.click(screen.getByRole('option', { name: /Rear door/ }));
    await act(async () => {
      void s.client.invalidateQueries({ queryKey: ['scan', 'admin-orgs'] });
      void s.client.refetchQueries({ type: 'active' });
    });
    await waitFor(() => expect(calls).toBeGreaterThan(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByTestId('scan-checking')).toBeNull();
    expect(screen.getByRole('combobox', { name: /Event/ })).toHaveTextContent('Rear door');
  });

  it('does not rejoin by itself after an unpair, but Start still works', async () => {
    const user = userEvent.setup();
    suppressStaffAutoStart();
    const s = setup({ access: linked(ev(S1, 'Front door')) });
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    await waitFor(() =>
      expect(s.joins).toEqual([{ sessionId: S1, deviceKey: expect.any(String) }]),
    );
  });

  it('starts a staff-only person at once with one event', async () => {
    const s = setup({ access: linked(ev(S1, 'Front door')) });
    await waitFor(() =>
      expect(s.joins).toEqual([{ sessionId: S1, deviceKey: expect.any(String) }]),
    );
    expect(await screen.findByText(/paused/)).toBeInTheDocument();
  });

  it('keeps Scan as Admin primary for a manager and never joins on its own', async () => {
    const user = userEvent.setup();
    const s = setup({
      memberships: () => json({ items: [manager] }),
      access: linked(ev(S1, 'Front door')),
    });
    expect(await screen.findByRole('button', { name: 'Scan as Admin' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Scan as staff' }));
    expect(await screen.findByTestId('scan-staff-scope')).toBeInTheDocument();
    expect(s.joins).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(s.joins).toHaveLength(1));
  });

  it('offers no staff route to a manager without a staff link', async () => {
    setup({ memberships: () => json({ items: [manager] }) });
    await screen.findByRole('button', { name: 'Scan as Admin' });
    expect(screen.queryByRole('button', { name: 'Scan as staff' })).toBeNull();
  });

  it('shows no empty state to a manager while memberships load', async () => {
    let resolve: (r: Response) => void = () => {};
    const pending = new Promise<Response>((r) => {
      resolve = r;
    });
    setup({ memberships: () => pending });
    await screen.findByTestId('scan-checking');
    expect(screen.queryByTestId('scan-staff-scope')).toBeNull();
    await act(async () => {
      resolve(json({ items: [manager] }));
      await pending;
    });
    await screen.findByRole('button', { name: 'Scan as Admin' });
    expect(screen.queryByTestId('scan-staff-scope')).toBeNull();
  });

  it('tells a linked person with no open event apart from no access', async () => {
    const a = setup({ access: linked() });
    expect(await screen.findByText('No open events. Ask a manager to start one.')).toBeVisible();
    a.view.unmount();
    setup({ access: { orgs: [] } });
    expect(await screen.findByText(/No scanning access/)).toBeVisible();
  });

  it('offers Sign in with Polaris ID to a magic-link session', async () => {
    setup({ amr: 'magic_link' });
    expect(await screen.findByRole('link', { name: 'Sign in with Polaris ID' })).toHaveAttribute(
      'href',
      '/auth/oidc/start?next=%2Fscan',
    );
  });

  it('falls back to the pairing screen when staff access is refused', async () => {
    setup({ accessResponse: () => problem(403, 'IDP_SIGN_IN_REQUIRED', 'Polaris ID needed.') });
    expect(await screen.findByTestId('scan-pair')).toBeInTheDocument();
  });

  it('lets a staff person return to events from the pairing screen', async () => {
    const user = userEvent.setup();
    setup({ access: linked(ev(S1, 'Front door'), ev(S2, 'Rear door')) });
    await user.click(await screen.findByRole('button', { name: 'Use pairing code' }));
    await user.click(await screen.findByRole('button', { name: 'Scan as staff' }));
    expect(await screen.findByTestId('scan-staff-scope')).toBeInTheDocument();
  });
});
