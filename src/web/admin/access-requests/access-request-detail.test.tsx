import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { emptyDraft } from '../users/invite/provision-draft.ts';
import { stashDraft } from '../users/invite/provision-stash.ts';
import { detail, handlers } from './kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

const at = (over: Record<string, unknown>, extra: Record<string, unknown> = {}, connected = true) =>
  renderApp(
    '/admin/platform/access-requests/r1',
    handlers(
      { '/api/v1/platform/access-requests/r1': () => json(detail(over)), ...extra },
      connected,
    ),
  );

const names = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('Access request detail', () => {
  it('offers set up, decline and delete on a pending request', async () => {
    await at({});
    expect(await screen.findByRole('button', { name: 'Set up account' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Decline' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    expect(screen.getByText('America/Los_Angeles')).toBeInTheDocument();
    expect(screen.queryByText('Times submitted')).toBeNull();
  });

  it('shows the submit count as a number when it is more than one', async () => {
    await at({ submitCount: 3 });
    expect(await screen.findByText('Times submitted')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('offers reopen and delete on a declined request', async () => {
    await at({ state: 'declined', declinedAt: 1 });
    await screen.findByRole('button', { name: 'Reopen' });
    expect(names()).not.toContain('Set up account');
    expect(names()).not.toContain('Decline');
    expect(names()).toContain('Delete');
  });

  it.each(['invited', 'done'])('offers only delete on a %s request', async (state) => {
    await at({ state });
    await screen.findByRole('button', { name: 'Delete' });
    expect(names()).not.toContain('Set up account');
    expect(names()).not.toContain('Reopen');
  });

  it('disables set up with a reason while Polaris ID is not connected', async () => {
    await at({}, {}, false);
    const btn = await screen.findByRole('button', { name: 'Set up account' });
    expect(btn).toBeDisabled();
    expect(screen.getByText('Polaris ID is not connected.')).toBeInTheDocument();
  });

  it('shows the flags', async () => {
    await at({
      plan: 'unsure',
      flags: { userId: 'u9', orgs: [{ id: 'o1', name: 'Acme', slug: 'acme', via: 'website' }] },
    });
    expect(await screen.findByRole('link', { name: 'Already a user' })).toHaveAttribute(
      'href',
      '/admin/platform/users/u9',
    );
    expect(screen.getByRole('link', { name: 'Matches Acme' })).toHaveAttribute(
      'href',
      '/admin/platform/orgs/o1',
    );
  });

  it('declines through the dialog', async () => {
    const bodies: unknown[] = [];
    await at(
      {},
      {
        '/api/v1/platform/access-requests/r1/decline': (_u: URL, init?: RequestInit) => {
          bodies.push(JSON.parse(String(init?.body)));
          return json(detail({ state: 'declined' }));
        },
      },
    );
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Decline' }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(bodies).toEqual([{ email: false }]));
  });

  it('confirms before deleting, then calls delete', async () => {
    const calls: string[] = [];
    await at(
      {},
      {
        '/api/v1/platform/access-requests/r1': (_u: URL, init?: RequestInit) => {
          calls.push(init?.method ?? 'GET');
          return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json(detail());
        },
      },
    );
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Delete the request from Maya Chen?')).toBeInTheDocument();
    expect(calls).not.toContain('DELETE');
    await ui.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(calls).toContain('DELETE'));
  });

  it('shows the email as text with a copy control, no mailto', async () => {
    await at({});
    await screen.findByRole('button', { name: 'Set up account' });
    expect(screen.getByText('maya@acme.example')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy email' })).toBeInTheDocument();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('links the website only when it is http or https', async () => {
    await at({ orgUrl: 'javascript:alert(1)' });
    await screen.findByText('javascript:alert(1)');
    expect(screen.queryByRole('link', { name: 'javascript:alert(1)' })).toBeNull();
  });

  it('links an https website safely', async () => {
    await at({});
    const link = await screen.findByRole('link', { name: 'https://acme.example' });
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('ignores a stash made for another request', async () => {
    stashDraft({ ...emptyDraft(), name: 'Other', accessRequestId: 'r9' });
    await at({});
    await screen.findByRole('button', { name: 'Set up account' });
    expect(screen.queryByRole('dialog', { name: 'New user' })).toBeNull();
  });

  it('reopens on a stash made for this request', async () => {
    stashDraft({ ...emptyDraft(), name: 'Typed', email: 'a@b.test', accessRequestId: 'r1' });
    await at({});
    expect(await screen.findByRole('dialog', { name: 'New user' })).toBeInTheDocument();
  });

  it('opens the wizard prefilled', async () => {
    await at({});
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Set up account' }));
    const dialog = await screen.findByRole('dialog', { name: 'New user' });
    expect(within(dialog).getByLabelText(/Email/)).toHaveValue('maya@acme.example');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Maya Chen');
  });
});
