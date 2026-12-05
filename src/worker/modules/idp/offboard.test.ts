import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { removeFakeIdp } from '../../../../test/helpers/fake-idp.ts';
import { makeApiKey, makeOrg, makeSession } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { AccessViewSchema, OffboardStartedSchema } from '../../../shared/contracts/idp-access.ts';
import { all, first, run } from '../../platform/db.ts';
import { membership, person, sponsor } from './access-test-fixtures.ts';
import { admin, f, installOpsRig, opOf, read, rig, runNext, start } from './ops-test-fixtures.ts';
import { insertGrant } from './repo-role-grants.ts';
import { recordApplied, recordObserved } from './repo-state.ts';
import { recordUsersPending, setUsersState } from './repo-users-member.ts';

installOpsRig();

const offboard = (id: string) => `/api/v1/users/${id}/offboard`;

/** A linked user who is a member and sponsored developer of one org, holds a support grant and has a platform key. */
async function target() {
  const org = await makeOrg(f());
  const keeper = await person(f(), { link: false });
  await membership(f(), org.id, keeper, ['org_admin']);
  const p = await person(f(), { link: true });
  const membershipId = await membership(f(), org.id, p, ['org_admin']);
  const sponsorId = await sponsor(f(), org.id, p);
  const now = rig.h.clock.now();
  await insertGrant(rig.h.env.DB, {
    id: f().ids.id(),
    userId: p.id,
    role: 'support',
    grantedBy: p.id,
    now,
  });
  await insertGrant(rig.h.env.DB, {
    id: f().ids.id(),
    userId: p.id,
    role: 'personal',
    grantedBy: p.id,
    now,
  });
  const key = await makeApiKey(f(), { orgId: null, kind: 'platform' });
  await withoutTrigger(rig.h.env.DB, 'api_keys_identity_immutable', () =>
    run(rig.h.env.DB, 'UPDATE api_keys SET created_by = ? WHERE id = ?', [p.id, key.id]),
  );
  const session = await makeSession(f(), { userId: p.id, roles: ['user'] });
  rig.idp.addAccount(p.subject, {
    class: 'linked',
    roles: ['console', 'developer', 'support', 'personal'],
  });
  for (const role of ['console', 'developer', 'support', 'personal'] as const)
    await recordApplied(rig.h.env.DB, {
      subject: p.subject,
      target: role,
      userId: p.id,
      observed: true,
      presence: 'passbook',
      now,
    });
  for (const role of ['console', 'developer', 'support', 'personal'] as const)
    rig.idp.accounts.get(p.subject)?.grants.add(role);
  return { org, p, membershipId, sponsorId, key, session };
}

describe('offboard', () => {
  it('a dry run returns the plan and changes nothing', async () => {
    const t = await target();
    const a = await admin();
    const res = await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true });
    expect(res.status).toBe(200);
    const body = OffboardStartedSchema.parse(await res.json());
    expect(body.operation).toBeNull();
    expect(body.plan).toMatchObject({
      userId: t.p.id,
      memberships: [{ membershipId: t.membershipId, org: { id: t.org.id } }],
      sponsorships: [{ org: { id: t.org.id } }],
      grants: ['personal', 'support'],
      platformKeys: [t.key.id],
      sessions: 1,
      removes: ['console', 'developer', 'support', 'personal'],
      external: [],
      blockers: [],
    });
    const user = await first<{ status: string }>(
      rig.h.env.DB,
      'SELECT status FROM users WHERE id = ?',
      [t.p.id],
    );
    expect(user?.status).toBe('active');
    expect(rig.queue.jobs).toEqual([]);
  });

  it('the plan lists a beta grant and the access card shows it', async () => {
    const t = await target();
    const a = await admin();
    await insertGrant(rig.h.env.DB, {
      id: f().ids.id(),
      userId: t.p.id,
      role: 'beta',
      grantedBy: t.p.id,
      now: rig.h.clock.now(),
    });
    const body = OffboardStartedSchema.parse(
      await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    expect(body.plan.grants).toEqual(['beta', 'personal', 'support']);
    const view = AccessViewSchema.parse(
      await (await rig.h.call(`/api/v1/users/${t.p.id}/access`, { headers: a.headers })).json(),
    );
    expect(view.roles.find((r) => r.role === 'beta')?.grantedAt).not.toBeNull();
  });

  it('the plan removes PassBook-added staff and beta groups and leaves the rest alone', async () => {
    const a = await admin();
    const removesOf = async (id: string) =>
      OffboardStartedSchema.parse(
        await (await start(offboard(id), 'POST', a.headers, { dryRun: true })).json(),
      ).plan;
    const t = await target();
    for (const role of ['staff', 'beta'] as const)
      await recordApplied(rig.h.env.DB, {
        subject: t.p.subject,
        target: role,
        userId: t.p.id,
        observed: true,
        presence: 'passbook',
        now: rig.h.clock.now(),
      });
    expect((await removesOf(t.p.id)).removes).toEqual(expect.arrayContaining(['staff', 'beta']));
    const bare = await person(f(), { link: true });
    const plan = await removesOf(bare.id);
    expect(plan.removes).toEqual([]);
    expect(plan.external).toEqual([]);
  });

  it('the plan says whether PassBook added the user to the users group', async () => {
    const t = await target();
    const a = await admin();
    const plan = async () =>
      OffboardStartedSchema.parse(
        await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
      ).plan;
    expect((await plan()).usersGroup).toBe(false);
    await recordUsersPending(rig.h.env.DB, t.p.subject, t.p.id, 1);
    expect((await plan()).usersGroup).toBe(false);
    await setUsersState(rig.h.env.DB, t.p.subject, 'confirmed');
    expect((await plan()).usersGroup).toBe(true);
  });

  it('ends exactly what the dry run listed, then removes the roles in Polaris ID', async () => {
    const t = await target();
    const a = await admin();
    const dry = OffboardStartedSchema.parse(
      await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    const res = await start(offboard(t.p.id), 'POST', a.headers, {});
    expect(res.status).toBe(202);
    const body = OffboardStartedSchema.parse(await res.clone().json());
    expect(body.plan).toEqual(dry.plan);
    const op = await opOf(res);
    expect(op).toMatchObject({ kind: 'idp.offboard', target: { type: 'user', id: t.p.id } });
    expect(res.headers.get('location')).toBe(`/api/v1/operations/${op.id}`);
    const db = rig.h.env.DB;
    const live = (sql: string, ...params: string[]) => first<{ n: number }>(db, sql, params);
    expect(
      (
        await live(
          'SELECT count(*) AS n FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL',
          t.p.id,
        )
      )?.n,
    ).toBe(0);
    expect(
      (
        await live(
          'SELECT count(*) AS n FROM developer_sponsors WHERE user_id = ? AND ended_at IS NULL',
          t.p.id,
        )
      )?.n,
    ).toBe(0);
    expect(
      (
        await live(
          'SELECT count(*) AS n FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL',
          t.p.id,
        )
      )?.n,
    ).toBe(0);
    expect(
      (
        await live(
          'SELECT count(*) AS n FROM api_keys WHERE id = ? AND revoked_at IS NULL',
          t.key.id,
        )
      )?.n,
    ).toBe(0);
    expect(
      (
        await live(
          'SELECT count(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL',
          t.p.id,
        )
      )?.n,
    ).toBe(0);
    expect(
      (await live("SELECT count(*) AS n FROM users WHERE id = ? AND status = 'disabled'", t.p.id))
        ?.n,
    ).toBe(1);
    await runNext(op);
    const done = await read(op.id, a.headers);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    expect(done.steps.map((s) => [s.key, s.state])).toEqual([
      ['revoke', 'done'],
      ['sync', 'done'],
      ['confirm', 'done'],
    ]);
    expect(done.result?.ids).toEqual({ external: '0' });
    expect([...(rig.idp.accounts.get(t.p.subject)?.roles ?? [])]).toEqual([]);
    const audit = await all<{ action: string }>(
      db,
      "SELECT action FROM audit_log WHERE target_id = ? AND action = 'idp.offboard'",
      [t.p.id],
    );
    expect(audit).toHaveLength(1);
  });

  it('disables the user and revokes sessions before any other write, and a retry finishes the plan', async () => {
    const t = await target();
    const a = await admin();
    const db = rig.h.env.DB;
    await run(
      db,
      "CREATE TRIGGER bt_offboard_key_fail BEFORE UPDATE ON api_keys BEGIN SELECT RAISE(ABORT, 'forced'); END",
    );
    try {
      expect((await start(offboard(t.p.id), 'POST', a.headers, {})).status).toBeGreaterThanOrEqual(
        500,
      );
    } finally {
      await run(db, 'DROP TRIGGER bt_offboard_key_fail');
    }
    const count = async (sql: string, id: string) => (await first<{ n: number }>(db, sql, [id]))?.n;
    expect(
      await count("SELECT count(*) AS n FROM users WHERE id = ? AND status = 'disabled'", t.p.id),
    ).toBe(1);
    expect(
      await count(
        'SELECT count(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NULL',
        t.p.id,
      ),
    ).toBe(0);
    expect(
      await count(
        'SELECT count(*) AS n FROM api_keys WHERE id = ? AND revoked_at IS NULL',
        t.key.id,
      ),
    ).toBe(1);
    const retry = await start(offboard(t.p.id), 'POST', a.headers, {});
    expect(retry.status).toBe(202);
    expect(
      await count(
        'SELECT count(*) AS n FROM api_keys WHERE id = ? AND revoked_at IS NULL',
        t.key.id,
      ),
    ).toBe(0);
    expect(
      await count(
        'SELECT count(*) AS n FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL',
        t.p.id,
      ),
    ).toBe(0);
  });

  it('lists a role added in Polaris ID and leaves it', async () => {
    const t = await target();
    rig.idp.accounts.get(t.p.subject)?.grants.delete('developer');
    await recordObserved(rig.h.env.DB, {
      subject: t.p.subject,
      target: 'developer',
      userId: t.p.id,
      observed: true,
      presence: 'external',
      now: rig.h.clock.now(),
    });
    const a = await admin();
    const dry = OffboardStartedSchema.parse(
      await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    expect(dry.plan).toMatchObject({
      removes: ['console', 'support', 'personal'],
      external: ['developer'],
    });
    const op = await opOf(await start(offboard(t.p.id), 'POST', a.headers, {}));
    await runNext(op);
    const done = await read(op.id, a.headers);
    expect(done.status, JSON.stringify(done.error)).toBe('succeeded');
    expect(done.result?.ids).toEqual({ external: '1' });
    expect(rig.idp.accounts.get(t.p.subject)?.roles.has('developer')).toBe(true);
  });

  it('refuses a platform admin (yourself too) and a last org admin, changing nothing', async () => {
    const a = await admin();
    const boss = await person(f(), { lastRoles: ['admin', 'user'] });
    await expectProblem(
      await start(offboard(boss.id), 'POST', a.headers, { dryRun: true }),
      409,
      'IDP_PLATFORM_ADMIN',
    );
    await expectProblem(
      await start(offboard(a.user.id), 'POST', a.headers, {}),
      409,
      'IDP_PLATFORM_ADMIN',
    );
    const org = await makeOrg(f());
    const lone = await person(f(), { link: true });
    await membership(f(), org.id, lone, ['org_admin']);
    const dry = OffboardStartedSchema.parse(
      await (await start(offboard(lone.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    expect(dry.plan.blockers).toEqual([
      { org: { id: org.id, name: org.name }, code: 'LAST_ORG_ADMIN' },
    ]);
    await expectProblem(
      await start(offboard(lone.id), 'POST', a.headers, {}),
      409,
      'LAST_ORG_ADMIN',
    );
    const row = await first<{ status: string }>(
      rig.h.env.DB,
      'SELECT status FROM users WHERE id = ?',
      [lone.id],
    );
    expect(row?.status).toBe('active');
    expect(rig.queue.jobs).toEqual([]);
  });

  it('keeps a membership of a deleted org and says so', async () => {
    const t = await target();
    const gone = await makeOrg(f());
    await run(rig.h.env.DB, "UPDATE orgs SET status = 'deleted' WHERE id = ?", [gone.id]);
    await membership(f(), gone.id, t.p, ['org_admin']);
    const a = await admin();
    const dry = OffboardStartedSchema.parse(
      await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    expect(dry.plan.kept).toEqual([{ org: { id: gone.id, name: gone.name } }]);
    expect(dry.plan.memberships.map((m) => m.org.id)).toEqual([t.org.id]);
  });

  it('also ends a membership of a suspended org, so re-enabling restores nothing', async () => {
    const t = await target();
    const idle = await makeOrg(f());
    await run(rig.h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [idle.id]);
    const idleId = await membership(f(), idle.id, t.p, ['org_admin']);
    const other = await person(f(), { link: false });
    await membership(f(), idle.id, other, ['org_admin']);
    const a = await admin();
    const dry = OffboardStartedSchema.parse(
      await (await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true })).json(),
    );
    expect(dry.plan.kept).toEqual([]);
    expect(dry.plan.memberships.map((m) => m.org.id).sort()).toEqual([idle.id, t.org.id].sort());
    expect((await start(offboard(t.p.id), 'POST', a.headers, {})).status).toBe(202);
    const row = await first<{ revoked_at: number | null }>(
      rig.h.env.DB,
      'SELECT revoked_at FROM org_memberships WHERE id = ?',
      [idleId],
    );
    expect(row?.revoked_at).not.toBeNull();
  });

  it('ends a sponsorship in a suspended org and finishes the offboard', async () => {
    const t = await target();
    const idle = await makeOrg(f());
    const keeper = await person(f(), { link: false });
    await membership(f(), idle.id, keeper, ['org_admin']);
    await sponsor(f(), idle.id, t.p);
    await run(rig.h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [idle.id]);
    const a = await admin();
    const res = await start(offboard(t.p.id), 'POST', a.headers, {});
    expect(res.status, await res.clone().text()).toBe(202);
    const left = await first<{ n: number }>(
      rig.h.env.DB,
      'SELECT count(*) AS n FROM developer_sponsors WHERE user_id = ? AND ended_at IS NULL',
      [t.p.id],
    );
    expect(left?.n).toBe(0);
    const user = await first<{ status: string }>(
      rig.h.env.DB,
      'SELECT status FROM users WHERE id = ?',
      [t.p.id],
    );
    expect(user?.status).toBe('disabled');
  });

  it('refuses a member of the platform admins group who has not signed in since', async () => {
    const t = await target();
    const a = await admin();
    rig.idp.accounts.get(t.p.subject)?.roles.add('platform_admin');
    await expectProblem(
      await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true }),
      409,
      'IDP_PLATFORM_ADMIN',
    );
  });

  it('refuses an account that is an admin in Polaris ID though the user has not signed in since', async () => {
    const t = await target();
    const a = await admin();
    const account = rig.idp.accounts.get(t.p.subject);
    if (account) account.isAdmin = true;
    await expectProblem(
      await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true }),
      409,
      'IDP_PLATFORM_ADMIN',
    );
  });

  it('refuses a user whose last roles do not parse', async () => {
    const t = await target();
    const a = await admin();
    await withoutTrigger(rig.h.env.DB, 'idp_dirty_user_roles', () =>
      run(rig.h.env.DB, "UPDATE users SET last_roles = '{}' WHERE id = ?", [t.p.id]),
    );
    await expectProblem(
      await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true }),
      409,
      'IDP_PLATFORM_ADMIN',
    );
  });

  it('answers a repeat with the same key by the first operation', async () => {
    const t = await target();
    const a = await admin();
    const headers = { ...a.headers, 'idempotency-key': 'offboard-1' };
    const first1 = await opOf(await start(offboard(t.p.id), 'POST', headers, {}));
    const again = await opOf(await start(offboard(t.p.id), 'POST', headers, {}));
    expect(again.id).toBe(first1.id);
    expect(rig.queue.jobs.filter((j) => j.kind === 'operation.run')).toHaveLength(1);
  });

  it('needs the Polaris ID binding', async () => {
    const t = await target();
    const a = await admin();
    removeFakeIdp(rig.h.env);
    await expectProblem(
      await start(offboard(t.p.id), 'POST', a.headers, { dryRun: true }),
      503,
      'IDP_UNAVAILABLE',
    );
  });
});
