import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ENTITLEMENT_PRESETS, presetValues } from '@/shared/contracts/entitlements.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { renderMembers } from '../../orgs/org-access-fixtures.ts';
import { created, handlers, next, open } from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

const sendOk = (bodies: unknown[], keys: (string | null)[] = []) => ({
  '/api/v1/platform/invitations': (_u: URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    return json({ ...created, link: 'https://wallet.test/invite#p_secret' }, 201);
  },
});

describe('New user wizard bodies', () => {
  it('sends the preselected organization from the Members page', async () => {
    const bodies: unknown[] = [];
    await renderMembers({
      handlers: handlers(true, {
        ...sendOk(bodies),
        '/api/v1/orgs/o1/members': () => json({ items: [], nextCursor: null }),
      }).handlers,
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'New user' }));
    const dialog = await screen.findByRole('dialog', { name: 'New user' });
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    expect(within(dialog).getByRole('radio', { name: 'Existing' })).toBeChecked();
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        groups: [],
        developer: false,
        support: false,
        personal: true,
        org: { mode: 'existing', orgId: 'o1', roles: ['pass_operator'] },
      },
    ]);
  });

  it('sends a new organization with its preset, and a reopened wizard gets a new key', async () => {
    const bodies: unknown[] = [];
    const keys: (string | null)[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies, keys)));
    const send = async () => {
      const { ui, dialog } = await open();
      await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
      await next(ui, dialog);
      await next(ui, dialog);
      await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
      await ui.type(within(dialog).getByLabelText(/Name/), 'Rain City Fit');
      await next(ui, dialog);
      await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
      await screen.findByText('Invitation sent', {}, { timeout: 4000 });
      await ui.click(screen.getByRole('button', { name: 'Done' }));
    };
    await send();
    await send();
    expect(bodies[0]).toMatchObject({
      org: { mode: 'new', name: 'Rain City Fit', slug: 'rain-city-fit', preset: 'standard' },
    });
    expect(bodies).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('offers no preset that belongs to one kind of org', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/entitlement-presets': () =>
          json({
            presets: ENTITLEMENT_PRESETS.map((p) => ({
              preset: p,
              label: PRESET_LABEL[p],
              revision: 1,
              updatedAt: 1_700_000_000_000,
              orgCount: 0,
              pendingOrgs: 0,
              values: presetValues(p),
            })),
          }),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.click(await within(dialog).findByRole('combobox', { name: /Plan/ }));
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(names).toContain(PRESET_LABEL.standard);
    expect(names).not.toContain(PRESET_LABEL.personal);
    expect(names).not.toContain(PRESET_LABEL.developer);
  });

  it.each([
    ['PROVISION_RATE', 429, 'Too many invitations. Try again later.'],
    ['PROVISION_ORG_NOT_FOUND', 404, 'Organization not found. Choose another.'],
    ['PROVISION_ORG_PERSONAL', 422, 'That is a personal organization. Choose another.'],
    ['PROVISION_SEND_FAILED', 502, 'Unable to deliver the invitation. Try again.'],
    ['PERSON_REQUIRED', 403, 'Sign in with Polaris ID as a person to send invitations.'],
    ['SOMETHING_ELSE', 400, 'The server broke.'],
  ])('maps %s', async (code, status, text) => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(status, code, 'The server broke.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect((await within(dialog).findAllByText(text)).length).toBeGreaterThan(0);
  });

  it('keeps the draft through a step-up and reopens at Review', async () => {
    const bodies: unknown[] = [];
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(403, 'STEP_UP_REQUIRED', 'Confirm.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      (await within(dialog).findAllByText('Confirm it is you, then send again.')).length,
    ).toBeGreaterThan(0);
    expect(sessionStorage.getItem('passbook:provision-user')).toContain('new@example.com');

    dismissStepUp();
    cleanup();
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const back = await screen.findByRole('dialog', { name: 'New user' });
    expect(await within(back).findByRole('button', { name: 'Send invitation' })).toBeEnabled();
    await userEvent.setup().click(within(back).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      expect.objectContaining({ email: 'new@example.com', developer: true, personal: true }),
    ]);
    expect(sessionStorage.getItem('passbook:provision-user')).toBeNull();
  });

  it('forgets the stored draft when the dialog closes', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(403, 'STEP_UP_REQUIRED', 'Confirm.'),
      }),
    );
    const { ui, dialog } = await open();
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('switch', { name: 'Developer' }));
    await next(ui, dialog);
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await within(dialog).findAllByText('Confirm it is you, then send again.');
    expect(sessionStorage.getItem('passbook:provision-user')).not.toBeNull();
    await ui.keyboard('{Escape}');
    await ui.keyboard('{Escape}');
    const discard = screen.queryByRole('button', { name: 'Discard' });
    if (discard) await ui.click(discard);
    await waitFor(() => expect(sessionStorage.getItem('passbook:provision-user')).toBeNull());
  });
});
