import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { agreementsApi, northwind, waiver } from './test-fixtures.ts';

afterEach(() => resetModeForTests());

const open = (handlers: Record<string, (url: URL, init?: RequestInit) => Response>) =>
  renderApp('/admin/scanning?tab=agreements&orgId=o1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers,
  });

describe('Agreements tab', () => {
  it('lists agreements with kind, version and status', async () => {
    const api = agreementsApi({
      agreements: [
        waiver(),
        waiver({ id: 'a2', title: 'Pool rules', kind: 'agreement', current: null }),
        waiver({ id: 'a3', title: 'Old release', archivedAt: 5 }),
      ],
    });
    await open(api.handlers);
    const table = await screen.findByRole('table', { name: 'Agreements' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Guest waiver');
    expect(rows[0]).toHaveTextContent('Waiver');
    expect(rows[0]).toHaveTextContent('v3');
    expect(rows[0]).toHaveTextContent('Live');
    expect(rows[1]).toHaveTextContent('Agreement');
    expect(rows[1]).toHaveTextContent('Draft');
    expect(rows[2]).toHaveTextContent('Archived');
    expect(screen.getByRole('link', { name: 'Guest waiver' })).toHaveAttribute(
      'href',
      expect.stringContaining('/scanning/agreements/a1'),
    );
  });

  it('shows the empty state with the create button inside it', async () => {
    await open(agreementsApi({ agreements: [] }).handlers);
    expect(await screen.findByText('No agreements yet')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'New agreement' })).toHaveLength(1);
  });

  it('creates a draft with the text and opens it', async () => {
    const api = agreementsApi({ agreements: [] });
    const { router } = await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New agreement' }));
    const dialog = await screen.findByRole('dialog', { name: 'New agreement' });
    await user.click(within(dialog).getByRole('radio', { name: 'Waiver' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Guardian signs' }));
    await user.type(within(dialog).getByLabelText(/Title/), 'Guest waiver');
    await user.type(within(dialog).getByLabelText(/Text/), 'I accept');
    expect(within(dialog).getByTestId('body-count')).toHaveTextContent('8 / 20,000');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(router.state.location.pathname).toContain('/agreements/a-new'));
    expect(api.calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/scan-agreements',
      body: { kind: 'waiver', title: 'Guest waiver', minors: 'guardian' },
    });
    expect(api.calls[1]).toMatchObject({
      path: '/api/v1/scan-agreements/a-new/versions',
      body: { title: 'Guest waiver', body: 'I accept', requiresReaccept: false },
    });
  });

  it('refuses an empty title and text before sending', async () => {
    const api = agreementsApi({ agreements: [] });
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New agreement' }));
    const dialog = await screen.findByRole('dialog', { name: 'New agreement' });
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByText('Enter a title of up to 80 characters.')).toBeVisible();
    expect(within(dialog).getByText('Enter the text.')).toBeVisible();
    expect(api.calls).toEqual([]);
  });

  it('flags text over the limit and shows the server refusal', async () => {
    const api = agreementsApi({ agreements: [] });
    const list = api.handlers['/api/v1/scan-agreements'] as (
      url: URL,
      init?: RequestInit,
    ) => Response;
    api.handlers['/api/v1/scan-agreements'] = (url, init) =>
      init?.method === 'POST'
        ? problem(422, 'VALIDATION_FAILED', 'Title is invalid.')
        : list(url, init);
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New agreement' }));
    const dialog = await screen.findByRole('dialog', { name: 'New agreement' });
    await user.type(within(dialog).getByLabelText(/Title/), 'Waiver');
    await user.click(within(dialog).getByLabelText(/Text/));
    await user.paste('x'.repeat(20_001));
    expect(within(dialog).getByTestId('body-count')).toHaveTextContent('20,001 / 20,000');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByText(/Shorten the text/)).toBeVisible();
    await user.clear(within(dialog).getByLabelText(/Text/));
    await user.type(within(dialog).getByLabelText(/Text/), 'ok');
    await user.click(within(dialog).getByRole('button', { name: 'Save draft' }));
    expect(await within(dialog).findByText('Title is invalid.')).toBeVisible();
  });

  it('archives after a confirm and restores from the menu', async () => {
    const api = agreementsApi();
    await open(api.handlers);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for Guest waiver' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive Guest waiver?' });
    expect(dialog).toHaveTextContent('Signed copies stay on record.');
    await user.click(within(dialog).getByRole('button', { name: 'Archive' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1',
        method: 'PATCH',
        body: { archived: true },
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Actions for Guest waiver' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Restore' }));
    await waitFor(() =>
      expect(api.calls).toContainEqual({
        path: '/api/v1/scan-agreements/a1',
        method: 'PATCH',
        body: { archived: false },
      }),
    );
  });

  it('shows the list error with a retry', async () => {
    const api = agreementsApi();
    api.handlers['/api/v1/scan-agreements'] = () => problem(500, 'INTERNAL', 'Boom.');
    await open(api.handlers);
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  const lacking = {
    '/api/v1/orgs/o1/entitlements': () =>
      json({ orgId: 'o1', preset: 'pro', label: 'Season Pass', items: [], usage: {} }),
  };
  const holds = {
    '/api/v1/orgs/o1/entitlements': () =>
      json({
        orgId: 'o1',
        preset: 'business',
        label: 'Backstage',
        items: [{ key: 'scanning.kioskWalkIn', value: true, source: 'preset' }],
        usage: {},
      }),
  };

  it('shows Included from Backstage when the plan lacks kiosk walk-ins', async () => {
    await open({ ...agreementsApi().handlers, ...lacking });
    expect(await screen.findByText(/Included from Backstage/)).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Agreements' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Agreements' })).toBeInTheDocument();
  });

  it('shows the list when the plan holds kiosk walk-ins', async () => {
    await open({ ...agreementsApi().handlers, ...holds });
    expect(await screen.findByRole('table', { name: 'Agreements' })).toBeInTheDocument();
  });

  it('works in Test mode without the plan', async () => {
    setMode('test');
    const api = agreementsApi();
    await open({ ...api.handlers, ...lacking });
    expect(await screen.findByRole('table', { name: 'Agreements' })).toBeInTheDocument();
    expect(screen.queryByText(/Included from/)).toBeNull();
  });

  it('gives a member without scanning:manage no New button and no actions column', async () => {
    const api = agreementsApi();
    await renderApp('/admin/scanning?tab=agreements&orgId=o1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'scanning:read'] })],
      selectedOrg: 'o1',
      handlers: api.handlers,
    });
    const table = await screen.findByRole('table', { name: 'Agreements' });
    expect(within(table).getByText('Guest waiver')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New agreement' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Actions for/ })).toBeNull();
  });

  it('gives a member the empty state without a create button', async () => {
    await renderApp('/admin/scanning?tab=agreements&orgId=o1', {
      session: 'admin',
      memberships: [membershipFixture('o1', { capabilities: ['org:read', 'scanning:read'] })],
      selectedOrg: 'o1',
      handlers: agreementsApi({ agreements: [] }).handlers,
    });
    expect(await screen.findByText('No agreements yet')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'New agreement' })).toBeNull();
  });

  it('puts a Plus icon on the empty-state button', async () => {
    await open(agreementsApi({ agreements: [] }).handlers);
    const button = await screen.findByRole('button', { name: 'New agreement' });
    expect(button.querySelector('svg')).not.toBeNull();
  });

  it('keeps the row menu out of the labelled lines in the stacked list', async () => {
    const api = agreementsApi();
    await open(api.handlers);
    const table = await screen.findByRole('table', { name: 'Agreements' });
    expect(within(table).getByRole('columnheader', { name: 'Actions' })).toBeInTheDocument();
  });
});
