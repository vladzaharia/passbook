import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { problem, renderApp } from '@/web/lib/test-utils.tsx';
import { incidentKeys } from '../queries.ts';
import { API, HOUR, incident, NOW, serve, update } from './incident-fixtures.ts';
import { canEditTitle, canEditUpdate, EDIT_WINDOW_MS, NO_CLOSURES } from './rules.ts';

const PATH = '/admin/platform/incidents/i1';
const open = async (inc: unknown, reply?: Parameters<typeof serve>[1]) => {
  const h = serve(inc, reply);
  const app = await renderApp(PATH, { session: 'admin', handlers: h.handlers });
  return { ...h, ...app };
};
const many = (n: number) => Array.from({ length: n }, (_, i) => update(`x${n - i}`));
const row = (surface: string) =>
  document.querySelector<HTMLElement>(`[data-surface="${surface}"]`) as HTMLElement;

describe('the 50 update cap', () => {
  it('at 49 every status is open and the counter is plain', async () => {
    await open(incident({ updates: many(49) }));
    expect(await screen.findByText('49 / 50 updates')).not.toHaveAttribute('data-capped');
    expect(screen.getByRole('radio', { name: 'Monitoring' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('at 50 only Resolved is open and the counter warns', async () => {
    await open(incident({ updates: many(50) }));
    expect(await screen.findByText('50 / 50 updates')).toHaveAttribute('data-capped', 'true');
    expect(screen.getByRole('radio', { name: 'Resolved' })).toBeChecked();
    for (const name of ['Investigating', 'Identified', 'Monitoring'])
      expect(screen.getByRole('radio', { name: name })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('the composer', () => {
  it('posts Resolved with the default text when the text is empty', async () => {
    const h = await open(incident());
    await userEvent.click(await screen.findByRole('radio', { name: 'Resolved' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Post update' }));
    const dialog = await screen.findByRole('dialog', { name: 'Resolve incident' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Resolve incident' }));
    await waitFor(() => expect(h.calls).toHaveLength(1));
    expect(h.calls[0]).toMatchObject({ body: { status: 'resolved', body: 'Resolved.' } });
  });

  it('follows the incident when a refetch changes its status', async () => {
    const h = await open(incident({ status: 'identified' }));
    expect(await screen.findByRole('radio', { name: 'Identified' })).toBeChecked();
    h.queryClient.setQueryData(incidentKeys.detail('i1'), {
      ...incident({ status: 'monitoring' }),
    });
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Monitoring' })).toBeChecked());
  });

  it('labels Edit by the status label', async () => {
    await open(incident());
    expect(
      await screen.findByRole('button', { name: 'Edit identified update' }),
    ).toBeInTheDocument();
  });
});

describe('where it shows', () => {
  it('a targeted incident is not on the public page', async () => {
    await open(incident({ audience: 'orgs' }));
    await screen.findByRole('button', { name: 'Post update' });
    expect(within(row('Public status page')).getByText('No')).toBeInTheDocument();
  });

  it('an Email Notice is not on scanners, with the rule as the reason', async () => {
    await open(incident({ component: 'email', impact: 'notice', audience: 'all' }));
    await screen.findByRole('button', { name: 'Post update' });
    const scanners = row('Scanners');
    expect(within(scanners).getByText('No')).toBeInTheDocument();
    expect(
      within(scanners).getByText('Needs Scanning, or Whole service or API at Degraded or Outage'),
    ).toBeInTheDocument();
  });

  it('an incident resolved 15 days ago is not on the public page', async () => {
    await open(
      incident({
        audience: 'all',
        status: 'resolved',
        resolvedAt: NOW - 15 * 24 * HOUR,
        updates: [update('u2', { postedAt: NOW - 15 * 24 * HOUR })],
      }),
    );
    await screen.findByText(/Cannot be reopened/);
    expect(within(row('Public status page')).getByText('No')).toBeInTheDocument();
  });

  it('an open Outage is pinned in the banner', async () => {
    await open(incident({ audience: 'all', impact: 'outage' }));
    await screen.findByRole('button', { name: 'Post update' });
    expect(within(row('Console banner')).getByText(/Cannot be dismissed/)).toBeInTheDocument();
    expect(within(row('Console banner')).queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });
});

describe('the title window', () => {
  const resolved = (ago: number) =>
    incident({ status: 'resolved', resolvedAt: NOW - ago, updates: [update('u2')] });

  it('ends 24 h after resolving', () => {
    const i = resolved(0) as Parameters<typeof canEditTitle>[0];
    const at = (ms: number) => canEditTitle(i, (i.resolvedAt ?? 0) + ms);
    expect(at(EDIT_WINDOW_MS - 1)).toBe(true);
    expect(at(EDIT_WINDOW_MS)).toBe(false);
    expect(at(25 * HOUR)).toBe(false);
  });

  it('a resolved incident 25 h ago has no Edit title and no title clause', async () => {
    await open(resolved(25 * HOUR));
    await screen.findByText(/Cannot be reopened/);
    expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull();
    expect(screen.queryByText(/Title editable for 24 h/)).toBeNull();
  });

  it('keeps Edit title hidden after INCIDENT_EDIT_CLOSED, whatever the clock says', async () => {
    await open(resolved(HOUR), (c) =>
      c.method === 'PATCH'
        ? problem(409, 'INCIDENT_EDIT_CLOSED', 'The title is closed.')
        : undefined,
    );
    expect(await screen.findByText(/Title editable for 24 h/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Edit title' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit title' });
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Title' }), ' now');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit title' })).toBeNull());
    expect(screen.queryByText(/Title editable for 24 h/)).toBeNull();
  });

  it('an update closed by the server stays without Edit', async () => {
    const i = incident() as Parameters<typeof canEditUpdate>[0];
    const u = { id: 'u2', postedAt: NOW - HOUR };
    expect(canEditUpdate(i, u, NOW)).toBe(true);
    expect(canEditUpdate(i, u, NOW, { ...NO_CLOSURES, updates: new Set(['u2']) })).toBe(false);
  });
});

describe('writes refresh the incident queries', () => {
  it('posting an update invalidates them', async () => {
    const h = await open(incident());
    const spy = vi.spyOn(h.queryClient, 'invalidateQueries');
    await userEvent.type(await screen.findByRole('textbox', { name: /Text/ }), 'More.');
    await userEvent.click(screen.getByRole('button', { name: 'Post update' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: incidentKeys.all }));
  });

  it('withdrawing invalidates them', async () => {
    const h = await open(incident());
    const spy = vi.spyOn(h.queryClient, 'invalidateQueries');
    await userEvent.click(await screen.findByRole('button', { name: 'Withdraw incident' }));
    const dialog = await screen.findByRole('alertdialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: incidentKeys.all }));
    expect(h.calls[0]).toMatchObject({ path: `${API}/withdraw` });
  });
});
