import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { dismissStepUp, stepUpState } from '@/web/lib/step-up.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers } from '../staff-test-fixtures.ts';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  dismissStepUp();
  resetModeForTests();
  vi.unstubAllGlobals();
});

const STORED: Record<string, unknown> = {
  'scan.badges.enabled': true,
  'scan.levels.signIn': 'medium',
  'scan.levels.approve': 'high',
  'scan.levels.access': 'low',
  'scan.overrideFactor': 'dynamic',
  'scan.overrideBudgetPerHour': 20,
};
const items = () =>
  Object.entries(STORED).map(([key, value]) => ({
    scope: 'org:o1',
    key,
    value,
    source: 'org',
    updatedAt: null,
    updatedBy: null,
  }));

function open(
  put: (body: { values: Record<string, unknown> }) => Response = () => json({ items: items() }),
  membership = northwind,
) {
  return renderApp('/admin/scanning?tab=settings', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [] }),
      '/api/v1/settings': (_url, init) =>
        init?.method === 'PUT' ? put(JSON.parse(String(init.body))) : json({ items: items() }),
    },
  });
}

const group = (name: string) => screen.findByRole('radiogroup', { name });

describe('Scanning settings', () => {
  it('shows stored levels with the credentials that qualify', async () => {
    await open();
    const signIn = await group(C.signIn);
    expect(within(signIn).getByRole('radio', { name: 'Medium' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('switch', { name: new RegExp(C.badgeSignIn) })).toBeChecked();
    expect(screen.getByText(SCAN_BADGE_COPY.badgesOn)).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: C.limit })).toHaveAttribute(
      'aria-valuenow',
      '20',
    );
  });

  it('warns when a level is lowered and saves through step-up', async () => {
    const user = userEvent.setup();
    const puts: Record<string, unknown>[] = [];
    let calls = 0;
    await open(({ values }) => {
      puts.push(values);
      calls += 1;
      return calls === 1 ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.') : json({ items: items() });
    });
    await user.click(within(await group(C.signIn)).getByRole('radio', { name: 'Low' }));
    expect(screen.getByText(SCAN_BADGE_COPY.lowerWarning)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: SCAN_BADGE_COPY.stepUp }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(stepUpState().label).toBe(C.stepUpLabel);
    expect(puts[0]).toEqual({ 'scan.levels.signIn': 'low' });
    fireEvent.click(screen.getByRole('button', { name: `Decrease ${C.limit}`, hidden: true }));
    await stepUpState().retry?.run();
    expect(puts).toHaveLength(2);
    expect(puts[1]).toEqual(puts[0]);
  });

  it('names the switch without the step-up label and flips Save both ways', async () => {
    const user = userEvent.setup();
    await open();
    const badges = await screen.findByRole('switch', { name: C.badgeSignIn });
    await user.click(badges);
    expect(screen.getByRole('button', { name: SCAN_BADGE_COPY.stepUp })).toBeInTheDocument();
    expect(screen.getByText(C.badgesOffWarning)).toBeInTheDocument();
    await user.click(badges);
    expect(screen.queryByRole('button', { name: SCAN_BADGE_COPY.stepUp })).not.toBeInTheDocument();
    expect(screen.queryByText(C.badgesOffWarning)).not.toBeInTheDocument();
  });

  it('warns on every weakening change, not only a level lowered to Low', async () => {
    const user = userEvent.setup();
    await open();
    await user.click(within(await group(C.approve)).getByRole('radio', { name: 'Medium' }));
    expect(screen.getAllByText(C.weaker)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(within(await group(C.managerBadge)).getByRole('radio', { name: C.anyBadge }));
    expect(screen.getAllByText(C.weaker)).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(screen.getByRole('button', { name: `Increase ${C.limit}` }));
    expect(screen.getAllByText(C.weaker)).toHaveLength(1);
  });

  it('refuses Polaris ID for staff sign-in without saving', async () => {
    const user = userEvent.setup();
    const put = vi.fn(() => json({ items: items() }));
    await open(put);
    await user.click(within(await group(C.approve)).getByRole('radio', { name: 'Polaris ID' }));
    expect(screen.getByText(C.topRefused)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.save }));
    expect(put).not.toHaveBeenCalled();
  });

  it('marks the level the server refused as Polaris ID, and clears it on the next pick', async () => {
    const user = userEvent.setup();
    const message = 'Top is for admins only. Choose Low, Medium or High.';
    await open(() =>
      problem(422, 'SCAN_LEVEL_TOP_REFUSED', message, [
        { path: 'scan.levels.signIn', code: 'SCAN_LEVEL_TOP_REFUSED', message },
      ]),
    );
    await user.click(within(await group(C.signIn)).getByRole('radio', { name: 'High' }));
    await user.click(screen.getByRole('button', { name: C.save }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(within(await group(C.signIn)).getByRole('radio', { name: 'Medium' }));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it('sends only the changed keys', async () => {
    const user = userEvent.setup();
    const puts: Record<string, unknown>[] = [];
    await open(({ values }) => {
      puts.push(values);
      return json({ items: items() });
    });
    await user.click(await screen.findByRole('button', { name: `Decrease ${C.limit}` }));
    await user.click(screen.getByRole('button', { name: C.save }));
    await waitFor(() => expect(puts).toEqual([{ 'scan.overrideBudgetPerHour': 19 }]));
  });

  it('reads only without org:manage', async () => {
    await open(
      undefined,
      membershipFixture('o1', {
        orgName: 'Northwind',
        orgSlug: 'northwind',
        capabilities: ['org:read', 'scanning:read'],
      }),
    );
    expect(await screen.findByRole('switch', { name: new RegExp(C.badgeSignIn) })).toBeDisabled();
    expect(screen.queryByRole('button', { name: C.save })).not.toBeInTheDocument();
  });
});
