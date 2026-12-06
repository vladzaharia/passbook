import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import {
  memoryStorage,
  northwind,
  openAction,
  otherHandlers,
  person,
} from './staff-test-fixtures.ts';
import { StaffTrainingCell } from './staff-training-cell.tsx';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

const AT = Date.UTC(2026, 11, 3, 18);
const row = (staffId: string, name: string, rounds: unknown[]) => ({
  staffId,
  name,
  role: 'door',
  disabledAt: null,
  rounds,
});
const scanner = (state: string, signedOff = false) => ({
  round: 'scanner',
  needed: true,
  state,
  practisedAt: state === 'practised' ? AT : null,
  signedOff: signedOff ? { by: 'u1', byName: 'Sam Lee', at: AT } : null,
});
const detail = (r: ReturnType<typeof row>) => ({ ...r, progress: [], signOffs: [] });

describe('Staff Trained column', () => {
  it('shows chips in words and filters by training state', async () => {
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () =>
          json({ items: [person(), person({ id: 'staff-2', name: 'Ana B.' })] }),
        '/api/v1/scan-staff/training': (u) =>
          json({
            items: [
              row('staff-1', 'Sam K.', [scanner('practised', true)]),
              row('staff-2', 'Ana B.', [scanner('not_started')]),
            ].filter((r) =>
              new URL(String(u), 'http://x').searchParams.get('filter') === 'not_practised'
                ? r.staffId === 'staff-2'
                : true,
            ),
          }),
      },
    });
    expect(await screen.findByText(/Signed off · Sam Lee · /)).toBeInTheDocument();
    expect(screen.getByText('Not started')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: /Trained/ }));
    await user.click(await screen.findByRole('option', { name: 'Not practised' }));
    expect(await screen.findByText('Ana B.')).toBeInTheDocument();
    expect(screen.queryByText('Sam K.')).not.toBeInTheDocument();
  });

  it('signs off chosen rounds and undoes and resets through confirms', async () => {
    const calls: string[] = [];
    const r = row('staff-1', 'Sam K.', [scanner('practised')]);
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [person()] }),
        '/api/v1/scan-staff/training': () => json({ items: [r] }),
        '/api/v1/scan-staff/staff-1/training/sign-off': (_u, init) => {
          calls.push(`sign-off ${init?.body}`);
          return json(detail(r));
        },
        '/api/v1/scan-staff/staff-1/training/reset-practice': (_u, init) => {
          calls.push(`reset ${init?.body}`);
          return json(detail(r));
        },
      },
    });
    const user = userEvent.setup();
    await openAction('Sam K.', 'Sign off');
    const form = await screen.findByRole('dialog', { name: 'Sign off Sam K.' });
    await user.click(within(form).getByRole('button', { name: 'Sign off' }));
    await vi.waitFor(() => expect(calls).toEqual(['sign-off {"rounds":["scanner"]}']));
    await openAction('Sam K.', 'Reset practice');
    const confirm = await screen.findByRole('alertdialog', { name: "Reset Sam K.'s practice?" });
    await user.click(within(confirm).getByRole('button', { name: 'Reset practice' }));
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    expect(screen.queryByRole('menuitem', { name: 'Undo sign-off' })).not.toBeInTheDocument();
  });

  it('offers no training actions without scanning:manage', async () => {
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [
        membershipFixture('o1', {
          orgName: 'Northwind',
          orgSlug: 'northwind',
          roles: ['read_only'],
          capabilities: ['org:read', 'scanning:read'],
        }),
      ],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [person()] }),
        '/api/v1/scan-staff/training': () =>
          json({ items: [row('staff-1', 'Sam K.', [scanner('practised')])] }),
      },
    });
    expect(await screen.findByText(/Practised · /)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions for Sam K.' })).not.toBeInTheDocument();
  });

  it('undoes a sign-off through its confirm', async () => {
    const calls: string[] = [];
    const r = row('staff-1', 'Sam K.', [scanner('practised', true)]);
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [person()] }),
        '/api/v1/scan-staff/training': () => json({ items: [r] }),
        '/api/v1/scan-staff/staff-1/training/undo-sign-off': (_u, init) => {
          calls.push(`undo ${init?.body}`);
          return json(detail(r));
        },
      },
    });
    const user = userEvent.setup();
    await openAction('Sam K.', 'Undo sign-off');
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Undo sign-off' }));
    await vi.waitFor(() => expect(calls).toEqual(['undo {"rounds":["scanner"]}']));
  });

  it('reads dates in the org zone, not the browser zone', () => {
    // 23:30 UTC on 3 December: still the 3rd in Samoa, already the 4th in Kiribati.
    const at = Date.UTC(2026, 11, 3, 23, 30);
    const rounds = [{ ...scanner('practised'), practisedAt: at }] as never;
    const { unmount } = render(<StaffTrainingCell rounds={rounds} zone="Pacific/Pago_Pago" />);
    expect(screen.getByText(/Practised · .*3/)).toBeInTheDocument();
    unmount();
    render(<StaffTrainingCell rounds={rounds} zone="Pacific/Kiritimati" />);
    expect(screen.getByText(/Practised · .*4/)).toBeInTheDocument();
  });

  it('shows None for a disabled person with no rounds', async () => {
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () =>
          json({ items: [person({ disabledAt: AT }), person({ id: 'staff-2', name: 'Ana B.' })] }),
        '/api/v1/scan-staff/training': () =>
          json({
            items: [
              { ...row('staff-1', 'Sam K.', []), disabledAt: AT },
              row('staff-2', 'Ana B.', [scanner('not_started')]),
            ],
          }),
      },
    });
    expect(await screen.findByText('Not started')).toBeInTheDocument();
    expect(screen.getByText('None')).toBeInTheDocument();
  });

  it('lists nobody when no one matches the Trained filter', async () => {
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [person()] }),
        '/api/v1/scan-staff/training': (u) =>
          json({
            items: new URL(String(u), 'http://x').searchParams.get('filter')
              ? []
              : [row('staff-1', 'Sam K.', [scanner('practised', true)])],
          }),
      },
    });
    expect(await screen.findByText('Sam K.')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: /Trained/ }));
    await user.click(await screen.findByRole('option', { name: 'Not practised' }));
    await vi.waitFor(() => expect(screen.queryByText('Sam K.')).not.toBeInTheDocument());
  });
});
