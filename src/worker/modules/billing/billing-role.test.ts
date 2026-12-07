import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeSession } from '../../../../test/helpers/index.ts';
import type { OrgRole } from '../../../shared/contracts/org-membership.ts';
import { run } from '../../platform/db.ts';
import { create, f, h, keyBody, member, org, setup, teardown } from '../api-keys/test-kit.ts';

beforeEach(async () => {
  await setup();
  await run(h.env.DB, 'DELETE FROM billing_subscriptions WHERE org_id = ?', [org.id]);
  await run(
    h.env.DB,
    `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, hold_until, change_kind)
     VALUES (?, ?, 1, 'standard', 'month', 'active', ?, NULL, 'admin')`,
    [`bsub-${org.id}`, org.id, h.clock.now() - 40 * 86_400_000],
  );
});
afterEach(teardown);

const PLAN_CHANGE = { plan: 'business', interval: 'month' };
const planChange = (headers: Record<string, string>) =>
  h.call(`/api/v1/orgs/${org.id}/billing/plan-change`, {
    method: 'POST',
    headers,
    json: PLAN_CHANGE,
  });

describe('Billing role: money', () => {
  it('asks a stale session to step up and admits a fresh one', async () => {
    const { user } = await member('billing');
    const stale = await makeSession(f(), {
      userId: user.id,
      roles: ['user'],
      authTime: h.clock.now() - 60 * 60_000,
    });
    await expectProblem(await planChange(stale.headers), 403, 'STEP_UP_REQUIRED');
    const fresh = await makeSession(f(), { userId: user.id, roles: ['user'] });
    expect((await planChange(fresh.headers)).status).toBe(200);
  });

  it('refuses a platform money route', async () => {
    const { session } = await member('billing');
    const res = await h.call('/api/v1/platform/billing/statements/none/approve', {
      method: 'POST',
      headers: session.headers,
      json: {},
    });
    await expectProblem(res, 403, 'FORBIDDEN');
  });

  it('refuses a personal key holding billing:write, to Billing and to an admin alike', async () => {
    const personal = {
      ...keyBody(org.id),
      kind: 'personal',
      mode: 'live',
      expiresAt: h.clock.now() + 30 * 86_400_000,
      scopes: ['billing:write'],
    };
    for (const role of ['billing', 'org_admin'] as OrgRole[]) {
      const { session } = await member(role);
      await expectProblem(
        await create(session.headers, personal),
        422,
        'API_KEY_SCOPE_SERVICE_ONLY',
      );
    }
  });

  it('refuses a Billing member a service key holding billing:write', async () => {
    const { session } = await member('billing');
    const res = await create(session.headers, {
      ...keyBody(org.id),
      kind: 'service',
      mode: 'live',
      scopes: ['billing:write'],
    });
    await expectProblem(res, 403, 'FORBIDDEN');
  });

  it('lets an integrations manager mint a service key holding billing:write', async () => {
    const { session } = await member('org_admin');
    const res = await create(session.headers, {
      ...keyBody(org.id),
      kind: 'service',
      mode: 'live',
      scopes: ['billing:write'],
    });
    expect(res.status).toBe(201);
  });

  it('answers MISSING_SCOPE to a key that holds billing:read only', async () => {
    const { session } = await member('org_admin');
    const made = await create(session.headers, {
      ...keyBody(org.id),
      kind: 'service',
      mode: 'live',
      scopes: ['billing:read'],
    });
    const { secret } = (await made.json()) as { secret: string };
    await expectProblem(
      await planChange({ authorization: `Bearer ${secret}` }),
      403,
      'MISSING_SCOPE',
    );
  });
});

describe('Billing role: granting', () => {
  it('needs a recent sign-in from the person who adds it', async () => {
    const admin = await member('org_admin');
    const target = await member('read_only');
    const stale = await makeSession(f(), {
      userId: admin.user.id,
      roles: ['user'],
      authTime: h.clock.now() - 60 * 60_000,
    });
    const body = { roles: ['read_only', 'billing'] };
    const path = `/api/v1/orgs/${org.id}/memberships/${target.membershipId}`;
    await expectProblem(
      await h.call(path, { method: 'PATCH', headers: stale.headers, json: body }),
      403,
      'STEP_UP_REQUIRED',
    );
  });
});

describe('Billing role: administering', () => {
  it('cannot change a membership or invite', async () => {
    const { session } = await member('billing');
    const target = await member('read_only');
    await expectProblem(
      await h.call(`/api/v1/orgs/${org.id}/memberships/${target.membershipId}`, {
        method: 'PATCH',
        headers: session.headers,
        json: { roles: ['read_only', 'billing'] },
      }),
      403,
      'FORBIDDEN',
    );
    await expectProblem(
      await h.call(`/api/v1/orgs/${org.id}/invitations`, {
        method: 'POST',
        headers: session.headers,
        json: { email: 'new-person@example.test', roles: ['billing'] },
      }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('data requests by role', () => {
  const list = (headers: Record<string, string>) =>
    h.call(`/api/v1/data-requests?orgId=${org.id}`, { headers });

  it('refuses a Billing-only member, a template author and an integration admin', async () => {
    for (const role of [
      'billing',
      'template_author',
      'template_reviewer',
      'integration_admin',
    ] as OrgRole[]) {
      const { session } = await member(role);
      expect((await list(session.headers)).status, role).toBe(403);
    }
  });

  it('refuses Billing a personal key holding data-requests:read', async () => {
    const { session } = await member('billing');
    const res = await create(session.headers, {
      ...keyBody(org.id),
      kind: 'personal',
      expiresAt: h.clock.now() + 30 * 86_400_000,
      scopes: ['data-requests:read'],
    });
    await expectProblem(res, 403, 'API_KEY_SCOPE_EXCEEDS_CREATOR');
  });

  it('refuses Billing every data-request write', async () => {
    const { session } = await member('billing');
    const writes: [string, object][] = [
      ['', { kind: 'export', contactEmail: 'who@example.test', verifiedBy: 'in_person' }],
      ['/none/approve', { rowVersion: 0 }],
      ['/none/decline', { reason: 'other', message: 'No.' }],
      ['/none/extend', { message: 'More time.' }],
      ['/none/withdraw', {}],
    ];
    for (const [path, json] of writes) {
      await expectProblem(
        await h.call(`/api/v1/data-requests${path}?orgId=${org.id}`, {
          method: 'POST',
          headers: session.headers,
          json,
        }),
        403,
        'FORBIDDEN',
      );
    }
  });

  it('refuses a Billing-only member a single request too', async () => {
    const { session } = await member('billing');
    const res = await h.call(`/api/v1/data-requests/none?orgId=${org.id}`, {
      headers: session.headers,
    });
    expect(res.status).toBe(403);
  });

  it('still lets the roles that read passes list them', async () => {
    for (const role of ['read_only', 'manager', 'pass_operator', 'org_admin'] as OrgRole[]) {
      const { session } = await member(role);
      expect((await list(session.headers)).status, role).toBe(200);
    }
  });
});
