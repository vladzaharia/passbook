import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { managedSession } from './test-fixtures.ts';
import { reachStep } from './wizard-test-nav.ts';

const northwind = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
const empty = () => json({ items: [], nextCursor: null });
const handlers = {
  '/api/v1/scan-setups': empty,
  '/api/v1/templates/eligible': empty,
  '/api/v1/scan-events': empty,
  '/api/v1/scanning-sessions': () => json({ items: [managedSession], nextCursor: null }),
  '/api/v1/scanning-sessions/session-1': () => json(managedSession),
};

async function openNew() {
  await renderApp('/admin/scanning?orgId=o1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers,
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'New session' }, { timeout: 20000 }));
  const dialog = screen.getByRole('dialog', { name: 'New session' });
  await user.type(within(dialog).getByRole('textbox', { name: 'Session name' }), 'Evening entry');
  return { user, dialog };
}

describe('session wizard rail and review', () => {
  it('shows values on the rail and a banded Review with what happens', {
    timeout: 120000,
  }, async () => {
    const { user, dialog } = await openNew();
    await reachStep(user, dialog, 'Set check-in rules');
    await user.click(within(dialog).getByRole('radio', { name: /^Once per day/ }));
    await reachStep(user, dialog, 'Set the customer screen');
    expect(within(dialog).getByRole('button', { name: /^Passes\s*Evening entry/ })).toBeVisible();
    expect(within(dialog).getByRole('button', { name: /^Admission\s*Once per day/ })).toBeVisible();
    await user.click(within(dialog).getByRole('switch', { name: 'Customise the customer screen' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Welcome' }), 'Hello');
    await reachStep(user, dialog, 'Check and create');
    for (const band of ['Passes', 'Admission', 'Access', 'Screen', 'Devices']) {
      expect(within(dialog).getByRole('region', { name: band })).toBeVisible();
    }
    expect(within(dialog).getByText('Devices added to it follow these rules.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Edit admission' }));
    expect(
      await within(dialog).findByRole('heading', { name: 'Set check-in rules' }),
    ).toBeVisible();
  });

  it('reads the customer screen as Off, then On as soon as the switch is on', {
    timeout: 120000,
  }, async () => {
    const { user, dialog } = await openNew();
    await reachStep(user, dialog, 'Set device defaults');
    expect(within(dialog).getByRole('button', { name: /^Screen\s*Off/ })).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: /^Screen/ }));
    await user.click(within(dialog).getByRole('switch', { name: 'Customise the customer screen' }));
    await reachStep(user, dialog, 'Set device defaults');
    expect(within(dialog).getByRole('button', { name: /^Screen\s*On/ })).toBeVisible();
  });

  it('names who approves on the Requests rail item when editing', { timeout: 120000 }, async () => {
    await renderApp('/admin/scanning/sessions/session-1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers,
    });
    const user = userEvent.setup();
    await user.click(
      (await screen.findAllByRole('button', { name: 'Edit' }, { timeout: 20000 })).at(
        -1,
      ) as HTMLElement,
    );
    const dialog = screen.getByRole('dialog', { name: 'Session rules' });
    expect(
      within(dialog).getByRole('button', { name: /^Requests\s*(Managers|Desk)/ }),
    ).toBeVisible();
  });
});
