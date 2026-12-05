import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/web/lib/test-utils.tsx';
import { HOUR, incident, NOW, serve, update } from './incident-fixtures.ts';

const PATH = '/admin/platform/incidents/i1';
const open = (inc: unknown, h = serve(inc)) =>
  renderApp(PATH, { session: 'admin', handlers: h.handlers }).then(() => h);
const post = () => screen.findByRole('button', { name: 'Post update' });

describe('incident detail: composer', () => {
  it('stays disabled until there is text, then posts the chosen status, impact and text', async () => {
    const h = await open(incident());
    const button = await post();
    expect(button).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'Identified' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Degraded' })).toBeChecked();
    expect(screen.getByText('2 / 50 updates')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Monitoring' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Text/ }), 'Fix deployed.');
    expect(screen.getByText('13 / 600')).toBeInTheDocument();
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/status/incidents/i1/updates',
      body: { status: 'monitoring', impact: 'degraded', body: 'Fix deployed.' },
    });
  });

  it('shows the over-limit error and blocks posting', async () => {
    await open(incident());
    await userEvent.click(await screen.findByRole('textbox', { name: /Text/ }));
    await userEvent.paste('x'.repeat(642));
    expect(
      await screen.findByText('Text is 42 characters over the limit. Shorten it.'),
    ).toBeInTheDocument();
    expect(screen.getByText('642 / 600')).toBeInTheDocument();
    expect(await post()).toBeDisabled();
  });

  it('posts Resolved through the update route after the Resolve dialog', async () => {
    const h = await open(incident());
    await userEvent.click(await screen.findByRole('radio', { name: 'Resolved' }));
    await userEvent.type(screen.getByRole('textbox', { name: /Text/ }), 'All clear.');
    await userEvent.click(await post());
    const dialog = await screen.findByRole('dialog', { name: 'Resolve incident' });
    expect(within(dialog).getByText('A resolved incident cannot be reopened.')).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Closing text' })).toHaveValue('All clear.');
    expect(h.calls).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve incident' }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({
      path: '/api/v1/status/incidents/i1/updates',
      body: { status: 'resolved', body: 'All clear.' },
    });
  });

  it('resolves from the header with "Resolved." prefilled', async () => {
    const h = await open(incident());
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Resolve incident' });
    expect(within(dialog).getByRole('textbox', { name: 'Closing text' })).toHaveValue('Resolved.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve incident' }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({
      path: '/api/v1/status/incidents/i1/resolve',
      body: { body: 'Resolved.' },
    });
  });
});

describe('incident detail: updates', () => {
  it('lists author and Edited, and offers Edit only inside 24 hours', async () => {
    const inc = incident({
      updates: [
        update('u2', { editedAt: NOW - HOUR / 2 }),
        update('u1', { postedAt: NOW - 30 * HOUR, postedByLabel: 'Luis' }),
      ],
    });
    const h = await open(inc);
    const list = await screen.findByRole('list', { name: 'Updates' });
    expect(within(list).getByText('Dana')).toBeInTheDocument();
    expect(within(list).getByText('Luis')).toBeInTheDocument();
    expect(within(list).getByText('Edited')).toBeInTheDocument();
    const edits = within(list).getAllByRole('button', { name: /^Edit/ });
    expect(edits).toHaveLength(1);
    await userEvent.click(edits[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog', { name: 'Edit update' });
    const field = within(dialog).getByRole('textbox', { name: 'Text' });
    await userEvent.clear(field);
    await userEvent.type(field, 'Corrected.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({
      method: 'PATCH',
      path: '/api/v1/status/incidents/i1/updates/u2',
      body: { body: 'Corrected.' },
    });
  });
});

describe('incident detail: states', () => {
  it('resolved: no composer or Resolve, a banner line and the title window', async () => {
    await open(
      incident({ status: 'resolved', resolvedAt: NOW - 2 * HOUR, updates: [update('u2')] }),
    );
    expect(await screen.findByText(/Cannot be reopened/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Post update' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit title' })).toBeInTheDocument();
    expect(screen.getByText('Title editable until')).toBeInTheDocument();
    expect(screen.getByText('Duration')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit organizations' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Withdraw incident' })).toBeInTheDocument();
  });

  it('withdrawn: read only, struck title, no edits and no Withdraw', async () => {
    await open(incident({ withdrawnAt: NOW - HOUR }));
    expect(await screen.findByText(/Read only/)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Scanner check-ins slow' }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Withdrawn').length).toBeGreaterThan(1);
    for (const name of [
      'Post update',
      'Resolve',
      'Edit title',
      'Withdraw incident',
      'Edit organizations',
    ])
      expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Edit / })).toBeNull();
  });

  it('shows not found for an unknown incident', async () => {
    await renderApp('/admin/platform/incidents/nope', { session: 'admin', handlers: {} });
    expect(await screen.findByText(/Incident not found|not found/i)).toBeInTheDocument();
  });
});
