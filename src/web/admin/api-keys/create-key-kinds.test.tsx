import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { planFixture } from '@/web/admin/plan/plan-fixtures.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { createKey, next, toReview } from './wizard-test-utils.ts';

const DAY = 86_400_000;
const created = (over: Record<string, unknown> = {}) => ({
  id: 'k1',
  orgId: 'o1',
  name: 'Mine',
  prefix: 'abc12345',
  secretPrefix: 'pbp_test_demo0001',
  scopes: ['passes:read'],
  createdBy: 'u1',
  createdByName: null,
  createdAt: 1_700_000_000_000,
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  secret: 'pbp_test_demo0001_demo',
  ...over,
});

async function openOrgDialog(onPost: (body: Record<string, unknown>) => unknown, preset?: string) {
  await renderApp('/admin/o/o1/api-keys', {
    session: 'admin',
    memberships: [membershipFixture('o1', { orgName: 'North' })],
    handlers: {
      ...(preset ? { '/api/v1/orgs/o1/plan': () => json({ ...planFixture(), preset }) } : {}),
      '/api/v1/api-keys': (_u, init) => {
        if (init?.method !== 'POST') return json({ items: [], nextCursor: null, revokedCount: 0 });
        return json(onPost(JSON.parse(String(init.body))), 201);
      },
    },
  });
  const user = userEvent.setup();
  await screen.findByText(/^No (active )?API keys$/);
  await user.click(screen.getByRole('button', { name: 'New API key' }));
  const dialog = await screen.findByRole('dialog', { name: 'New API key' });
  await user.type(within(dialog).getByLabelText(/Name/), 'Mine');
  return { user, dialog };
}

describe('key type, role and expiry', () => {
  it('a personal key offers only short expiries and is sent as personal', async () => {
    let body: Record<string, unknown> = {};
    const { user, dialog } = await openOrgDialog((b) => {
      body = b;
      return created({ kind: 'personal' });
    });
    await user.click(within(dialog).getByRole('radio', { name: /Personal/ }));
    await next(user, dialog);
    await next(user, dialog);
    const expiry = await within(dialog).findByRole('radiogroup', { name: 'Expires' });
    expect(
      within(expiry)
        .getAllByRole('radio')
        .map((o) => o.getAttribute('aria-label') ?? o.textContent),
    ).toEqual([
      expect.stringMatching(/^7 days/),
      expect.stringMatching(/^30 days/),
      expect.stringMatching(/^90 days/),
    ]);
    await user.click(within(expiry).getByRole('radio', { name: /^30 days/ }));
    await toReview(user, dialog);
    expect(within(dialog).getByText(/Personal/)).toBeInTheDocument();
    await createKey(user, dialog);
    await waitFor(() => expect(body.kind).toBe('personal'));
    expect(body.expiresAt).toBeGreaterThan(Date.now() + 29 * DAY);
    expect(body.expiresAt).toBeLessThan(Date.now() + 31 * DAY);
  });

  it('the IP allowlist is Included from Backstage on a lower plan, and a switch on Backstage', async () => {
    const low = await openOrgDialog(() => created(), 'standard');
    await next(low.user, low.dialog);
    await next(low.user, low.dialog);
    expect(await within(low.dialog).findByText(/Included from Backstage/)).toBeInTheDocument();
    expect(within(low.dialog).queryByRole('switch', { name: 'Limit to IPs' })).toBeNull();
  });

  it('a plan with the IP allowlist offers the switch', async () => {
    const high = await openOrgDialog(() => created(), 'business');
    await next(high.user, high.dialog);
    await next(high.user, high.dialog);
    expect(
      await within(high.dialog).findByRole('switch', { name: 'Limit to IPs' }),
    ).toBeInTheDocument();
    expect(within(high.dialog).queryByText(/Included from/)).toBeNull();
  });

  it('a role replaces the scope list and is sent as roles', async () => {
    let body: Record<string, unknown> = {};
    const { user, dialog } = await openOrgDialog((b) => {
      body = b;
      return created({ scopes: [], roles: ['pass_operator'] });
    });
    await next(user, dialog);
    expect(
      await within(dialog).findByRole('checkbox', { name: 'Read passes' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('radio', { name: 'Issuer' }));
    expect(within(dialog).queryByRole('checkbox', { name: 'Read passes' })).toBeNull();
    await next(user, dialog);
    await next(user, dialog);
    expect(
      within(await within(dialog).findByRole('region', { name: 'Access' })).getByText('Issuer'),
    ).toBeInTheDocument();
    await createKey(user, dialog);
    await waitFor(() => expect(body.roles).toEqual(['pass_operator']));
    expect(body.scopes).toEqual([]);
    expect(body.kind).toBe('service');
  });

  it('Enter advances a valid step and stays put on an invalid one', async () => {
    const { user, dialog } = await openOrgDialog(() => created());
    // The footer's Next is the form's default button. user-event's Enter looks for a submit button
    // inside the form only, so submit the way the browser does for it.
    const enter = () => dialog.querySelector('form')?.requestSubmit();
    enter();
    expect(
      await within(dialog).findByRole('heading', { name: 'What it can do' }),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Back' }));
    await user.clear(within(dialog).getByLabelText(/Name/));
    enter();
    expect(within(dialog).getByRole('heading', { name: 'Name the key' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('allows going back only to done steps', async () => {
    const { user, dialog } = await openOrgDialog(() => created());
    const rail = within(dialog).getByRole('navigation', { name: 'Steps' });
    expect(within(rail).queryByRole('button')).toBeNull();
    await next(user, dialog);
    await user.click(within(rail).getByRole('button', { name: /Basics/ }));
    expect(
      await within(dialog).findByRole('heading', { name: 'Name the key' }),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Name/)).toHaveValue('Mine');
  });

  it('lists the start of each secret, the kind and the role of a key', async () => {
    await renderApp('/admin/o/o1/api-keys', {
      session: 'admin',
      memberships: [membershipFixture('o1', { orgName: 'North' })],
      handlers: {
        '/api/v1/api-keys': () =>
          json({
            items: [
              created({
                id: 'a',
                name: 'Mine',
                kind: 'personal',
                roles: ['read_only'],
                scopes: [],
              }),
              created({ id: 'b', name: 'Old', secretPrefix: undefined, prefix: 'zzz99999' }),
            ],
            nextCursor: null,
            revokedCount: 0,
          }),
      },
    });
    expect(await screen.findByText('pbp_test_demo0001')).toBeInTheDocument();
    expect(screen.getByText('Personal')).toBeInTheDocument();
    expect(screen.getByText('Viewer')).toBeInTheDocument();
    expect(screen.getByText('wlt_zzz99999')).toBeInTheDocument();
  });
});
