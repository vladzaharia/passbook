import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { ENTITLEMENT_PRESETS, presetValues } from '@/shared/contracts/entitlements.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { renderMembers } from '../../orgs/org-access-fixtures.ts';
import {
  handlers,
  next,
  open,
  pickRoles,
  planOf,
  sendOk,
  toAccess,
} from './provision-test-kit.tsx';

afterEach(() => {
  dismissStepUp();
  sessionStorage.clear();
});

describe('New user wizard bodies', () => {
  it('sends the fixed organization from the Members page', async () => {
    const bodies: unknown[] = [];
    await renderMembers({
      handlers: handlers(true, {
        ...sendOk(bodies),
        '/api/v1/orgs/o1/members': () => json({ items: [], nextCursor: null }),
        '/api/v1/platform/orgs/o1/plan': () => json({ ...planOf(1, null), orgId: 'o1' }),
      }).handlers,
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Invite member' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite member' });
    await ui.type(within(dialog).getByLabelText(/Email/), 'new@example.com');
    await next(ui, dialog);
    expect(within(dialog).getByRole('checkbox', { name: 'Console Access' })).toBeChecked();
    await next(ui, dialog);
    expect(within(dialog).queryByRole('radio', { name: 'Existing' })).toBeNull();
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      {
        email: 'new@example.com',
        groups: [],
        developer: false,
        support: false,
        personal: false,
        platformAdmin: false,
        orgs: [{ mode: 'existing', orgId: 'o1', roles: ['pass_operator'], staff: false }],
      },
    ]);
  });

  it('sends a new organization with its preset, and a reopened wizard gets a new key', async () => {
    const bodies: unknown[] = [];
    const keys: (string | null)[] = [];
    await renderApp('/admin/users', handlers(true, sendOk(bodies, keys)));
    const send = async () => {
      const { ui, dialog } = await open();
      await toAccess(ui, dialog);
      await pickRoles(ui, dialog, 'Console Access');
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
      orgs: [
        {
          mode: 'new',
          name: 'Rain City Fit',
          slug: 'rain-city-fit',
          preset: 'standard',
          staff: false,
        },
      ],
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
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await within(dialog).findByText(PRESET_LABEL.standard);
    expect(within(dialog).queryByText(PRESET_LABEL.personal)).toBeNull();
    expect(within(dialog).queryByText(PRESET_LABEL.developer)).toBeNull();
  });

  it.each([
    ['PROVISION_SUPPORT_ALONE', 422, 'Support needs developer access or an organization.'],
    [
      'PROVISION_ORG_INVITATION_ENDED',
      409,
      'The organization invitation ended. Send a new invitation.',
    ],
    ['PLATFORM_INVITE_PENDING', 409, 'This address already has a pending invitation.'],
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
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect((await within(dialog).findAllByText(text)).length).toBeGreaterThan(0);
  });

  it('returns to Organizations with the slug marked when it is reserved', async () => {
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': () => problem(400, 'ORG_SLUG_RESERVED', 'Reserved.'),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Console Access');
    await ui.click(within(dialog).getByRole('radio', { name: 'New' }));
    await ui.type(within(dialog).getByLabelText(/Name/), 'Personal Gym');
    await next(ui, dialog);
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(
      await within(dialog).findByText('That slug is reserved. Choose another.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Slug/)).toBeInvalid();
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
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(stepUpState().label).toBe('Sending the invitation');
    expect(within(dialog).queryByText(/send again/)).toBeNull();
    expect(sessionStorage.getItem('passbook:provision-user')).toContain('new@example.com');

    dismissStepUp();
    cleanup();
    await renderApp('/admin/users', handlers(true, sendOk(bodies)));
    const back = await screen.findByRole('dialog', { name: 'New user' });
    expect(await within(back).findByRole('button', { name: 'Send invitation' })).toBeEnabled();
    await userEvent.setup().click(within(back).getByRole('button', { name: 'Send invitation' }));
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toEqual([
      expect.objectContaining({ email: 'new@example.com', developer: true, personal: false }),
    ]);
    expect(sessionStorage.getItem('passbook:provision-user')).toBeNull();
  });

  it('sends once from the step-up dialog and keeps the draft meanwhile', async () => {
    const bodies: unknown[] = [];
    const keys: (string | null)[] = [];
    const ok = sendOk(bodies, keys)['/api/v1/platform/invitations'];
    let calls = 0;
    await renderApp(
      '/admin/users',
      handlers(true, {
        '/api/v1/platform/invitations': (u: URL, init?: RequestInit) =>
          ++calls === 1 ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.') : ok(u, init),
      }),
    );
    const { ui, dialog } = await open();
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(
      within(dialog).getByRole('button', { name: 'Send invitation', hidden: true }),
    ).toBeEnabled();
    setStepUpPhase('confirmed');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Could not send')).toBeNull();
    expect(within(dialog).getByText('Review')).toBeInTheDocument();
    await runStepUpRetry();
    await screen.findByText('Invitation sent', {}, { timeout: 4000 });
    expect(bodies).toHaveLength(1);
    expect(calls).toBe(2);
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
    await toAccess(ui, dialog);
    await pickRoles(ui, dialog, 'Developer Access');
    await ui.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(sessionStorage.getItem('passbook:provision-user')).not.toBeNull();
    await ui.keyboard('{Escape}');
    await ui.keyboard('{Escape}');
    const discard = screen.queryByRole('button', { name: 'Discard' });
    if (discard) await ui.click(discard);
    await waitFor(() => expect(sessionStorage.getItem('passbook:provision-user')).toBeNull());
  });
});
