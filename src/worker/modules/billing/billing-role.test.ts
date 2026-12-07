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
    expect(res.status).toBe(403);
  });

  it('refuses minting a key that holds billing:write', async () => {
    const { session } = await member('billing');
    const res = await create(session.headers, { ...keyBody(org.id), scopes: ['billing:write'] });
    expect(res.status).toBe(403);
    const roleKey = await create(session.headers, {
      ...keyBody(org.id),
      scopes: [],
      roles: ['billing'],
    });
    expect(roleKey.status).toBe(403);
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
