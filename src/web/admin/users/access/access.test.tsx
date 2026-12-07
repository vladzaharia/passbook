import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { PLATFORM_ADMIN_COPY as C } from '@/shared/copy/platform-admin.ts';
import { STEP_UP_COPY } from '@/shared/copy/step-up.ts';
import { STEP_UP_ACTIONS } from '@/shared/copy/step-up-actions.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import { json, problem, renderApp, sessionFixture } from '@/web/lib/test-utils.tsx';

const NOW = 1_700_000_000_000;
const detail = {
  id: 'u2',
  name: 'Ada Lovelace',
  primaryEmail: 'ada@example.com',
  status: 'active',
  lastRoles: ['user'],
  createdAt: NOW,
  lastLoginAt: NOW,
  passCount: 0,
  signInMethods: ['oidc'],
  emails: [{ email: 'ada@example.com', verifiedVia: 'oidc', verifiedAt: NOW }],
  identities: [],
  sessions: [],
  passes: [],
  recentAudit: [],
};
const role = (name: string, over: Record<string, unknown> = {}) => ({
  role: name,
  wanted: false,
  present: false,
  presence: 'none',
  held: false,
  memberships: [],
  sponsorships: [],
  grantedAt: null,
  error: null,
  ...over,
});
const access = (over: Record<string, unknown> = {}) => ({
  userId: 'u2',
  connected: true,
  platformAdmin: false,
  adminGrant: false,
  adminPending: false,
  inUsersGroup: true,
  disabled: false,
  linked: true,
  account: { class: 'created', disabledInIdp: false },
  roles: [
    role('console', {
      wanted: true,
      present: true,
      memberships: [{ org: { id: 'o1', name: 'Acme' } }],
    }),
    role('developer'),
    role('support'),
  ],
  ...over,
});
const operation = (over: Record<string, unknown> = {}) => ({
  id: 'op1',
  kind: 'idp.restore',
  title: 'Restoring access',
  text: 'Restoring access',
  status: 'running',
  orgId: null,
  mode: null,
  target: { type: 'user', id: 'u2' },
  step: null,
  steps: [],
  attempt: 1,
  cancelable: false,
  cancelRequested: false,
  startedBy: { type: 'user', id: 'u1' },
  createdAt: NOW,
  startedAt: NOW,
  updatedAt: NOW,
  finishedAt: null,
  error: null,
  result: null,
  revision: 1,
  pollAfterMs: 1000,
  ...over,
});

const base = {
  '/api/v1/users/u2': () => json(detail),
  '/api/v1/settings': () => json({ items: [], oidc: {} }),
  '/api/v1/platform/idp/groups': () => json({ items: [], nextCursor: null }),
  '/api/v1/users/u2/claims': () => json({ claims: {}, otherKeys: 0 }),
};
const open = (
  handlers: Record<string, (url: URL, init?: RequestInit) => Response | Promise<Response>>,
) => renderApp('/admin/users/u2', { session: 'admin', handlers: { ...base, ...handlers } });

describe('user Access card', () => {
  it('shows the roles with why, and has no axe violations', async () => {
    const { container } = await open({ '/api/v1/users/u2/access': () => json(access()) });
    const card = (await screen.findByRole('heading', { name: 'Polaris ID access' })).closest(
      'div.relative',
    ) as HTMLElement;
    expect(within(card).getByText('Created by PassBook')).toBeInTheDocument();
    expect(within(card).getByText('From 1 membership')).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });

  it('shows a Support row only while the user holds a support grant', async () => {
    await open({ '/api/v1/users/u2/access': () => json(access()) });
    await screen.findByText('Created by PassBook');
    expect(screen.queryByText(IDP_COPY.role.support)).toBeNull();
  });

  it('keeps the Support row of a held grant so it can be revoked', async () => {
    await open({
      '/api/v1/users/u2/access': () =>
        json(
          access({
            roles: [
              role('console'),
              role('developer'),
              role('support', { grantedAt: NOW, present: true }),
            ],
          }),
        ),
    });
    expect(await screen.findByText(IDP_COPY.role.support)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
  });

  it('hides every Polaris ID surface while the binding is absent', async () => {
    await open({ '/api/v1/users/u2/access': () => json(access({ connected: false })) });
    expect(await screen.findByRole('heading', { name: 'Ada Lovelace' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Polaris ID access')).toBeNull());
    expect(screen.queryByRole('heading', { name: 'Claims' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Offboard' })).toBeNull();
  });

  it('restores a paused role after a confirm and shows the operation', async () => {
    const calls: string[] = [];
    await open({
      '/api/v1/users/u2/access': () =>
        json(
          access({
            roles: [
              role('console', { held: true, presence: 'passbook' }),
              role('developer'),
              role('support'),
            ],
          }),
        ),
      '/api/v1/users/u2/holds/console': (_u, init) => {
        calls.push(String(init?.method));
        return json({ operation: operation() }, 202);
      },
      '/api/v1/operations/op1': () => json(operation()),
    });
    const ui = userEvent.setup();
    expect(await screen.findByText('Access paused')).toBeInTheDocument();
    await ui.click(screen.getByRole('button', { name: 'Restore' }));
    const dialog = await screen.findByRole('alertdialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(calls).toEqual(['DELETE']));
    expect(await screen.findByRole('region', { name: 'Restoring access' })).toBeInTheDocument();
  });

  it('grants developer access', async () => {
    const bodies: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () => json(access()),
      '/api/v1/users/u2/roles': (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(access());
      },
    });
    const ui = userEvent.setup();
    await screen.findByText('Polaris ID access');
    const row = screen.getByText('Developer', { selector: 'span' }).closest('li') as HTMLElement;
    await ui.click(within(row).getByRole('button', { name: 'Grant' }));
    await waitFor(() => expect(bodies).toEqual([{ role: 'developer', grant: true }]));
  });
});

describe('Personal org role', () => {
  const withPersonal = (personal: Record<string, unknown>) =>
    access({
      roles: [role('console'), role('developer'), role('support'), role('personal', personal)],
    });
  const personalRow = () =>
    screen.getByText('Personal org', { selector: 'span' }).closest('li') as HTMLElement;

  it('grants it like the developer row', async () => {
    const bodies: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () => json(withPersonal({})),
      '/api/v1/users/u2/roles': (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(withPersonal({}));
      },
    });
    await screen.findByText('Polaris ID access');
    await userEvent.setup().click(within(personalRow()).getByRole('button', { name: 'Grant' }));
    await waitFor(() => expect(bodies).toEqual([{ role: 'personal', grant: true }]));
  });

  it('revokes after the confirm', async () => {
    const bodies: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () =>
        json(withPersonal({ wanted: true, present: true, presence: 'passbook', grantedAt: NOW })),
      '/api/v1/users/u2/roles': (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(withPersonal({}));
      },
    });
    const ui = userEvent.setup();
    await screen.findByText('Polaris ID access');
    await ui.click(within(personalRow()).getByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Revoke personal org?')).toBeInTheDocument();
    expect(within(dialog).getByText('Their org is suspended.')).toBeInTheDocument();
    await ui.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(bodies).toEqual([{ role: 'personal', grant: false }]));
  });

  it('adopts an addition made in Polaris ID by granting it', async () => {
    const bodies: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () => json(withPersonal({ present: true, presence: 'external' })),
      '/api/v1/users/u2/roles': (_u, init) => {
        bodies.push(JSON.parse(String(init?.body)));
        return json(withPersonal({ wanted: true, present: true, grantedAt: NOW }));
      },
    });
    await screen.findByText('Polaris ID access');
    const row = personalRow();
    expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull();
    await userEvent.setup().click(within(row).getByRole('button', { name: 'Adopt' }));
    await waitFor(() => expect(bodies).toEqual([{ role: 'personal', grant: true }]));
  });
});

describe('Offboard', () => {
  const plan = (over: Record<string, unknown> = {}) => ({
    userId: 'u2',
    memberships: [{ org: { id: 'o1', name: 'Acme' }, membershipId: 'm1' }],
    kept: [],
    sponsorships: [],
    grants: [],
    personalKeys: 0,
    platformKeys: [],
    sessions: 2,
    sandboxOrgId: null,
    removes: ['console'],
    external: [],
    blockers: [],
    ...over,
  });

  it('reads the dry-run plan, then needs the name typed, then starts the operation', async () => {
    const posts: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () => json(access()),
      '/api/v1/users/u2/offboard': (_u, init) => {
        const body = JSON.parse(String(init?.body));
        posts.push(body);
        return body.dryRun
          ? json({ plan: plan(), operation: null })
          : json(
              {
                plan: plan(),
                operation: operation({ kind: 'idp.offboard', title: 'Offboarding' }),
              },
              202,
            );
      },
      '/api/v1/operations/op1': () =>
        json(operation({ kind: 'idp.offboard', title: 'Offboarding' })),
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Offboard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Offboard Ada Lovelace?' });
    // The shared typed confirm: no X, a field that checks the word.
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(await within(dialog).findByText(/Leaves 1 organization: Acme/)).toBeInTheDocument();
    expect(within(dialog).getByText('2 sessions ended')).toBeInTheDocument();
    const go = within(dialog).getByRole('button', { name: 'Offboard' });
    expect(go).toBeDisabled();
    await ui.type(within(dialog).getByLabelText(/Type Ada Lovelace/), 'Ada Lovelace');
    await ui.click(go);
    await waitFor(() => expect(posts).toEqual([{ dryRun: true }, { dryRun: false }]));
  });

  it('blocks the confirm while an org would lose its last admin', async () => {
    await open({
      '/api/v1/users/u2/access': () => json(access()),
      '/api/v1/users/u2/offboard': () =>
        json({
          plan: plan({ blockers: [{ org: { id: 'o1', name: 'Acme' }, code: 'LAST_ORG_ADMIN' }] }),
          operation: null,
        }),
    });
    const ui = userEvent.setup();
    await ui.click(await screen.findByRole('button', { name: 'Offboard' }));
    const dialog = await screen.findByRole('dialog', { name: 'Offboard Ada Lovelace?' });
    expect(await within(dialog).findByText('Acme would lose its last admin.')).toBeInTheDocument();
    await ui.type(within(dialog).getByLabelText(/Type Ada Lovelace/), 'Ada Lovelace');
    expect(within(dialog).getByRole('button', { name: 'Offboard' })).toBeDisabled();
  });
});

describe('Groups and Claims', () => {
  describe.each([
    ['fresh', 'oidc', 0, 'Add claim'],
    ['stale', 'oidc', 11 * 60_000, IDP_COPY.claimsStale],
    ['break-glass', 'breakglass', 0, IDP_COPY.claimsBreakGlass],
  ] as const)('claims on a %s session', (state, amr, age, expected) => {
    it('asks only when the session qualifies', async () => {
      const asked: string[] = [];
      await renderApp('/admin/users/u2', {
        session: 'admin',
        handlers: {
          ...base,
          '/api/v1/session': () =>
            json({ ...sessionFixture('admin', amr), authTime: Date.now() - age }),
          '/api/v1/users/u2/access': () => json(access()),
          '/api/v1/users/u2/claims': () => {
            asked.push('claims');
            return json({ claims: {}, otherKeys: 0 });
          },
        },
      });
      expect(await screen.findByText(expected)).toBeInTheDocument();
      expect(asked).toEqual(state === 'fresh' ? ['claims'] : []);
      if (state === 'stale') {
        await userEvent.setup().click(screen.getByRole('button', { name: IDP_COPY.claimsSignIn }));
        expect(await screen.findByText(STEP_UP_COPY.title)).toBeInTheDocument();
        expect(stepUpState().label).toBe(IDP_COPY.claimsStepUp.label);
        expect(stepUpState().retry?.label).toBe(IDP_COPY.claimsStepUp.retry);
        dismissStepUp();
      }
    });
  });

  it('asks to sign in when the window regains focus past the step-up window', async () => {
    const signedIn = Date.now() - 9 * 60_000;
    await renderApp('/admin/users/u2', {
      session: 'admin',
      handlers: {
        ...base,
        '/api/v1/session': () => json({ ...sessionFixture('admin', 'oidc'), authTime: signedIn }),
        '/api/v1/users/u2/access': () => json(access()),
        '/api/v1/users/u2/claims': () => json({ claims: {}, otherKeys: 0 }),
      },
    });
    expect(await screen.findByText('Add claim')).toBeInTheDocument();
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 2 * 60_000);
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(await screen.findByText(IDP_COPY.claimsStale)).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('lists manual groups and claims, and adds a typed claim', async () => {
    const patches: unknown[] = [];
    await open({
      '/api/v1/users/u2/access': () => json(access()),
      '/api/v1/platform/idp/groups': () =>
        json({
          items: [
            {
              key: 'staff',
              kind: 'custom',
              name: 'passbook_g_staff',
              friendlyName: 'Staff',
              members: 1,
              claims: [],
              otherClients: 0,
              flags: [],
              rules: 0,
              manual: 1,
            },
          ],
          nextCursor: null,
        }),
      '/api/v1/platform/idp/groups/staff/members': () =>
        json({
          items: [
            {
              id: 'gm1',
              subject: 's1',
              userId: 'u2',
              source: 'manual',
              createdAt: NOW,
              name: null,
              email: null,
            },
          ],
          nextCursor: null,
        }),
      '/api/v1/users/u2/claims': (_u, init) => {
        if (init?.method === 'PATCH') {
          patches.push(JSON.parse(String(init.body)));
          return json({ set: ['dept'], removed: [], dryRun: false });
        }
        return json({ claims: { team: { type: 'text', value: 'ops' } }, otherKeys: 2 });
      },
    });
    const ui = userEvent.setup();
    expect(await screen.findByText('Staff')).toBeInTheDocument();
    expect(await screen.findByText('2 other claims set in Polaris ID.')).toBeInTheDocument();
    await ui.click(screen.getByRole('button', { name: 'Add claim' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add claim' });
    await ui.type(within(dialog).getByLabelText(/Key/), 'dept');
    await ui.type(within(dialog).getByLabelText(/Value/), '123');
    await ui.click(within(dialog).getByRole('button', { name: 'Save claim' }));
    await waitFor(() =>
      expect(patches).toEqual([{ set: { dept: { type: 'text', value: '123' } } }]),
    );
  });

  describe('platform admin and users group', () => {
    const status =
      (over: Record<string, unknown> = {}) =>
      () =>
        json({
          connected: true,
          state: 'ok',
          transport: 'service_binding',
          layout: 'v2',
          origin: 'https://id.example.test',
          mode: 'live',
          frozen: false,
          keyExpiresAt: null,
          problems: [],
          setupBlock: [],
          issues: [],
          signup: null,
          client: null,
          budget: {},
          lastScimAt: null,
          drift: {},
          breakerOpen: false,
          protectedMembers: true,
          ...over,
        });
    const ready = { '/api/v1/platform/idp': status() };
    const confirmIn = async (ui: ReturnType<typeof userEvent.setup>, label: string) => {
      const dialog = await screen.findByRole('alertdialog');
      await ui.click(within(dialog).getByRole('button', { name: label }));
    };

    it('shows the users group from the access view and makes an admin after a confirm', async () => {
      const calls: string[] = [];
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access()),
        '/api/v1/users/u2/platform-admin': (_u, init) => {
          calls.push(String(init?.method));
          return json({ userId: 'u2', platformAdmin: true, group: 'in' });
        },
      });
      const ui = userEvent.setup();
      expect(await screen.findByText(C.inGroup)).toBeInTheDocument();
      await ui.click(await screen.findByRole('button', { name: C.makeAdmin }));
      await confirmIn(ui, C.makeAdmin);
      await waitFor(() => expect(calls).toEqual(['POST']));
      expect(await screen.findByText(C.made)).toBeInTheDocument();
    });

    it('reads the live grant, not the roles at last sign-in', async () => {
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access({ adminGrant: true, platformAdmin: false })),
      });
      const row = (await screen.findByText(C.grantRow)).closest('li') as HTMLElement;
      expect(within(row).getByText(C.on)).toBeInTheDocument();
      expect(within(row).getByRole('button', { name: C.remove })).toBeInTheDocument();
    });

    it('revokes an admin and warns when the Polaris ID group still holds them', async () => {
      const calls: string[] = [];
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access({ adminGrant: true })),
        '/api/v1/users/u2/platform-admin': (_u, init) => {
          calls.push(String(init?.method));
          return json({ userId: 'u2', platformAdmin: false, group: 'external' });
        },
      });
      const ui = userEvent.setup();
      await ui.click(await screen.findByRole('button', { name: C.remove }));
      await confirmIn(ui, C.remove);
      await waitFor(() => expect(calls).toEqual(['DELETE']));
      expect(await screen.findByText(`${C.removed}. ${C.stillIn}`)).toBeInTheDocument();
    });

    it('offers Confirm and Remove in Polaris ID for an admin added there', async () => {
      const urls: string[] = [];
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access({ platformAdmin: true })),
        '/api/v1/users/u2/platform-admin': (u, init) => {
          urls.push(`${init?.method} ${u.search}`);
          return json({ userId: 'u2', platformAdmin: false, group: 'in' });
        },
      });
      const ui = userEvent.setup();
      expect(await screen.findByText(C.source.polaris_id)).toBeInTheDocument();
      await ui.click(await screen.findByRole('button', { name: `${C.grantRow} actions` }));
      expect(await screen.findByRole('menuitem', { name: C.confirm })).toBeInTheDocument();
      await ui.click(screen.getByRole('menuitem', { name: C.removeExternal }));
      await confirmIn(ui, C.remove);
      await waitFor(() => expect(urls).toEqual(['DELETE ?group=remove_external']));
    });

    it('shows a pending removal with no action', async () => {
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access({ adminGrant: false, adminPending: true })),
      });
      const row = (await screen.findByText(C.grantRow)).closest('li') as HTMLElement;
      expect(within(row).getByText(C.pending)).toBeInTheDocument();
      expect(within(row).queryByRole('button')).toBeNull();
    });

    it('hides the write controls without protected members', async () => {
      await open({
        '/api/v1/platform/idp': status({ protectedMembers: false }),
        '/api/v1/users/u2/access': () => json(access()),
      });
      await screen.findByText(C.grantRow);
      expect(screen.queryByRole('button', { name: C.makeAdmin })).toBeNull();
    });

    it('shows the unavailable sentence on a 503', async () => {
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access()),
        '/api/v1/users/u2/platform-admin': () => problem(503, 'IDP_UNAVAILABLE', C.unavailable),
      });
      const ui = userEvent.setup();
      await ui.click(await screen.findByRole('button', { name: C.makeAdmin }));
      await confirmIn(ui, C.makeAdmin);
      expect(await screen.findByText(C.unavailable)).toBeInTheDocument();
    });

    it('opens step-up on remove, then reports the outcome after the retry', async () => {
      let n = 0;
      await open({
        ...ready,
        '/api/v1/users/u2/access': () => json(access({ adminGrant: true })),
        '/api/v1/users/u2/platform-admin': () =>
          ++n === 1
            ? problem(403, 'STEP_UP_REQUIRED', 'Confirm.')
            : json({ userId: 'u2', platformAdmin: false, group: 'in' }),
      });
      const ui = userEvent.setup();
      await ui.click(await screen.findByRole('button', { name: C.remove }));
      await confirmIn(ui, C.remove);
      await waitFor(() => expect(stepUpState().phase).toBe('asked'));
      expect(stepUpState().label).toBe(STEP_UP_ACTIONS.revokeAdmin.label);
      setStepUpPhase('confirmed');
      await runStepUpRetry();
      expect(await screen.findByText(C.removed)).toBeInTheDocument();
      dismissStepUp();
    });
  });
});
