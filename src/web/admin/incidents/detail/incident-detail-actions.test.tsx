import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { problem, renderApp } from '@/web/lib/test-utils.tsx';
import { API, incident, serve } from './incident-fixtures.ts';

const PATH = '/admin/platform/incidents/i1';
const open = async (inc: unknown, reply?: Parameters<typeof serve>[1]) => {
  const h = serve(inc, reply);
  await renderApp(PATH, { session: 'admin', handlers: h.handlers });
  return h;
};

describe('incident detail: organizations', () => {
  it('sends the new list and refuses an empty one', async () => {
    const h = await open(incident());
    await userEvent.click(await screen.findByRole('button', { name: 'Edit organizations' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit organizations' });
    const save = within(dialog).getByRole('button', { name: 'Save' });
    const north = await within(dialog).findByRole('checkbox', { name: /Northwind/ });
    const harbor = within(dialog).getByRole('checkbox', { name: /Harbor/ });
    await userEvent.click(north);
    await userEvent.click(harbor);
    await userEvent.click(save);
    expect(
      await within(dialog).findByText('Choose at least one organization.'),
    ).toBeInTheDocument();
    expect(h.calls).toHaveLength(0);
    await userEvent.click(await within(dialog).findByRole('checkbox', { name: /Elm Gym/ }));
    await userEvent.click(save);
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ method: 'PATCH', path: API, body: { orgIds: ['o3'] } });
  });

  it('is not offered for a public incident', async () => {
    await open(incident({ audience: 'all', orgs: [] }));
    await screen.findByRole('button', { name: 'Post update' });
    expect(screen.queryByRole('button', { name: 'Edit organizations' })).toBeNull();
  });
});

describe('incident detail: withdraw', () => {
  it('asks for confirmation before sending', async () => {
    const h = await open(incident());
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw incident' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Withdraw incident?')).toBeInTheDocument();
    expect(h.calls).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ path: `${API}/withdraw` });
  });
});

describe('incident detail: where it shows', () => {
  it('follows the audience and state of the incident', async () => {
    await open(incident({ audience: 'orgs' }));
    await screen.findByRole('button', { name: 'Post update' });
    const rows = document.querySelectorAll('[data-surface]');
    expect(rows).toHaveLength(3);
    for (const r of Array.from(rows))
      expect(within(r as HTMLElement).getByText(/^(Yes|No)$/)).toBeInTheDocument();
  });

  it('shows a dashed Not shown box for a withdrawn incident on every surface', async () => {
    await open(incident({ withdrawnAt: Date.now() - 1000 }));
    await screen.findByText(/Read only/);
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-surface]'));
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(within(r).getByText('No')).toBeInTheDocument();
      expect(within(r).getByText('Not shown')).toBeInTheDocument();
    }
  });
});

describe('incident detail: server refusals', () => {
  const body = async (code: string, detail: string, status = 409) =>
    open(incident(), (c) => (c.method === 'POST' ? problem(status, code, detail) : undefined));

  it('shows INCIDENT_UPDATES_FULL where the person posts', async () => {
    await body(
      'INCIDENT_UPDATES_FULL',
      'This incident has 50 updates. Resolve it or start a new one.',
    );
    await userEvent.type(await screen.findByRole('textbox', { name: /Text/ }), 'More.');
    await userEvent.click(await screen.findByRole('button', { name: 'Post update' }));
    expect(await screen.findByText(/has 50 updates/)).toBeInTheDocument();
  });

  it('puts INCIDENT_NAMES_ORG on the text field', async () => {
    const h = serve(incident(), (c) =>
      c.method === 'POST'
        ? problem(422, 'INCIDENT_NAMES_ORG', 'Invalid', [
            { path: 'body', message: 'Names an organization. Remove the name.' },
          ])
        : undefined,
    );
    await renderApp(PATH, { session: 'admin', handlers: h.handlers });
    await userEvent.type(
      await screen.findByRole('textbox', { name: /Text/ }),
      'Northwind is down.',
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Post update' }));
    expect(await screen.findByText('Names an organization. Remove the name.')).toBeInTheDocument();
  });
});
