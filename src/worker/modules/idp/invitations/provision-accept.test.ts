import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeOrg, makeSession } from '../../../../../test/helpers/index.ts';
import { run } from '../../../platform/db.ts';
import { addOrgEntitlements } from '../../../platform/entitlements.ts';
import { createServiceContext } from '../../../platform/service-context.ts';
import { f } from '../../api-keys/test-kit.ts';
import { offboardPlan } from '../offboard-plan.ts';
import {
  challenge,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { admin } from './platform-test-fixtures.ts';
import { assertEntitlementColumns, ENTITLEMENT_COLUMNS } from './repo-provision-columns.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const ROLES = ['user', 'developer', 'console', 'personal'] as const;
let n = 0;
const slug = () => `acc-${++n}-${r.h.clock.now() % 100_000}`;

async function provision(org: object, email = 'ada@agency.test') {
  const who = await admin();
  const res = await r.h.call('/api/v1/platform/invitations', {
    method: 'POST',
    headers: who.headers,
    json: { email: r.addr(email), name: 'Ada', personal: true, org },
  });
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; link: string };
  return { who, id: made.id, secret: made.link.split('#')[1] as string, email: r.addr(email) };
}
const existing = () => provision({ mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] });
const fresh = (s: string) => provision({ mode: 'new', name: 'Ada Co', slug: s });

async function signedIn(secret: string, email = 'ada@agency.test', idpEmail = email) {
  const p = await person(r, email, [...ROLES]);
  expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
  const id = [...r.idp.signups.keys()].at(-1) as string;
  r.idp.completeSignup(id, p.subject, { email: r.addr(idpEmail), emailVerified: true });
  return p;
}
const accept = (secret: string, headers: Record<string, string>) =>
  post(r, '/accept', { token: secret }, headers);

/** Everything an accept writes, for a "nothing written" check. */
async function written(id: string, userId: string, s?: string) {
  const [p] = await rowsOf(
    r,
    'SELECT accepted_at, accepted_org_id FROM platform_invitations WHERE id = ?',
    [id],
  );
  return {
    accepted: p?.accepted_at ?? null,
    org: p?.accepted_org_id ?? null,
    memberships: (await rowsOf(r, 'SELECT id FROM org_memberships WHERE user_id = ?', [userId]))
      .length,
    grants: (await rowsOf(r, 'SELECT id FROM platform_role_grants WHERE user_id = ?', [userId]))
      .length,
    orgs: s ? (await rowsOf(r, 'SELECT id FROM orgs WHERE slug LIKE ?', [`${s}%`])).length : 0,
  };
}
const NOTHING = { accepted: null, org: null, memberships: 0, grants: 0, orgs: 0 };

describe('provision accept, existing org', () => {
  it('joins through the paired org invitation, grants personal, audits without the address, and replays', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const m = await rowsOf(r, 'SELECT org_id, roles FROM org_memberships WHERE user_id = ?', [
      p.user.id,
    ]);
    expect(m).toEqual([{ org_id: r.orgId, roles: '["pass_operator"]' }]);
    expect(await written(inv.id, p.user.id)).toMatchObject({
      org: r.orgId,
      memberships: 1,
      grants: 1,
    });
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await written(inv.id, p.user.id)).toMatchObject({ memberships: 1, grants: 1 });
    const audits = await rowsOf(
      r,
      `SELECT action, detail FROM audit_log WHERE target_id IN (?, ?) OR (org_id = ? AND actor_id = ?)`,
      [inv.id, r.orgId, r.orgId, p.user.id],
    );
    const actions = audits.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'idp.provision_accept',
        'org_invitation.accept',
        'org_membership.create',
      ]),
    );
    const detail = String(audits.find((a) => a.action === 'idp.provision_accept')?.detail);
    expect(detail).toContain('"org":"existing"');
    expect(detail).toContain('"personal":true');
    expect(JSON.stringify(audits)).not.toContain('agency.test');
  });

  it('a forwarded link opened by a different signed-in person grants nothing', async () => {
    const inv = await existing();
    await signedIn(inv.secret);
    const stranger = await person(r, 'stranger@else.test', [...ROLES]);
    await expectProblem(
      await accept(inv.secret, stranger.session.headers),
      403,
      'INVITATION_EMAIL_MISMATCH',
    );
    expect(await written(inv.id, stranger.user.id)).toEqual(NOTHING);
  });

  it('the address PassBook verified must match, whatever the IdP sign-up says', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret, 'other@agency.test', 'ada@agency.test');
    await expectProblem(
      await accept(inv.secret, p.session.headers),
      403,
      'INVITATION_EMAIL_MISMATCH',
    );
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('accept after revoke grants nothing', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    const del = await r.h.call(`/api/v1/platform/invitations/${inv.id}`, {
      method: 'DELETE',
      headers: inv.who.headers,
    });
    expect(del.status).toBe(200);
    await expectProblem(await accept(inv.secret, p.session.headers), 400, 'INVITATION_INVALID');
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('accept after the claim window grants nothing', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    r.h.clock.advance(8 * 86_400_000 + 1000);
    await expectProblem(await accept(inv.secret, p.session.headers), 400, 'INVITATION_INVALID');
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('grants nothing when the creator lost platform admin before accept', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    await run(r.h.env.DB, `UPDATE users SET last_roles = '["user"]' WHERE id = ?`, [inv.who.id]);
    await expectProblem(await accept(inv.secret, p.session.headers), 400, 'INVITATION_INVALID');
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('grants nothing when the paired org invitation was revoked in between', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      'UPDATE org_invitations SET revoked_at = ? WHERE id = (SELECT org_invitation_id FROM platform_invitations WHERE id = ?)',
      [r.h.clock.now(), inv.id],
    );
    await expectProblem(
      await accept(inv.secret, p.session.headers),
      409,
      'PROVISION_ORG_INVITATION_ENDED',
    );
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('grants nothing when the org was suspended in between', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    await run(r.h.env.DB, `UPDATE orgs SET status = 'suspended' WHERE id = ?`, [r.orgId]);
    await expectProblem(await accept(inv.secret, p.session.headers), 409, 'INVITATION_CONFLICT');
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });
});

describe('provision accept, session and column guards', () => {
  it('refuses a weak session (email link) with IDP_SIGN_IN_REQUIRED and writes nothing', async () => {
    const inv = await existing();
    const p = await signedIn(inv.secret);
    const weak = await makeSession(f(), { userId: p.user.id, amr: 'magic_link' });
    await expectProblem(await accept(inv.secret, weak.headers), 403, 'IDP_SIGN_IN_REQUIRED');
    expect(await written(inv.id, p.user.id)).toEqual(NOTHING);
  });

  it('pins the columns addOrgEntitlements writes, and throws on any drift', () => {
    const seen: Record<string, string[]> = {};
    addOrgEntitlements(
      {
        insertSelect: (table, columns) => {
          seen[table] = columns;
        },
      },
      createServiceContext(r.h.env, { clock: r.h.clock }).ids,
      'org',
      'standard',
      1,
    );
    expect(seen).toEqual(
      Object.fromEntries(Object.entries(ENTITLEMENT_COLUMNS).map(([t, c]) => [t, [...c]])),
    );
    for (const [table, columns] of Object.entries(ENTITLEMENT_COLUMNS)) {
      expect(() => assertEntitlementColumns(table, columns)).not.toThrow();
      expect(() => assertEntitlementColumns(table, [...columns].reverse())).toThrow(/changed/);
      expect(() => assertEntitlementColumns(table, [...columns, 'extra'])).toThrow(/changed/);
    }
    expect(() => assertEntitlementColumns('billing_other', ['org_id'])).toThrow(/changed/);
  });
});

describe('provision accept, new org', () => {
  it('makes the org with the invitee as its only admin, on the plan defaults; offboarding then blocks', async () => {
    const s = slug();
    const inv = await fresh(s);
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const [org] = await rowsOf(r, 'SELECT id, name, status FROM orgs WHERE slug = ?', [s]);
    expect(org).toMatchObject({ name: 'Ada Co', status: 'active' });
    const id = String(org?.id);
    expect(
      await rowsOf(r, 'SELECT user_id, roles FROM org_memberships WHERE org_id = ?', [id]),
    ).toEqual([{ user_id: p.user.id, roles: '["org_admin"]' }]);
    // The same rows `addOrgEntitlements` gives every org: the preset, a billable account, an active first subscription.
    const [ent] = await rowsOf(r, 'SELECT preset FROM org_entitlements WHERE org_id = ?', [id]);
    expect(ent).toBeDefined();
    expect(await rowsOf(r, 'SELECT billable FROM billing_accounts WHERE org_id = ?', [id])).toEqual(
      [{ billable: 1 }],
    );
    expect(
      await rowsOf(
        r,
        'SELECT plan_id, catalog_version, status, change_kind FROM billing_subscriptions WHERE org_id = ?',
        [id],
      ),
    ).toEqual([{ plan_id: ent?.preset, catalog_version: 1, status: 'active', change_kind: 'new' }]);
    expect(await written(inv.id, p.user.id)).toMatchObject({ org: id, memberships: 1 });
    const audits = await rowsOf(
      r,
      'SELECT action, detail FROM audit_log WHERE org_id = ? OR target_id = ?',
      [id, inv.id],
    );
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['org.create', 'idp.provision_accept']),
    );
    expect(JSON.stringify(audits)).not.toContain('agency.test');
    const ctx = createServiceContext(r.h.env, { clock: r.h.clock });
    const plan = await offboardPlan(ctx, p.user.id);
    expect(JSON.stringify(plan.blockers)).toContain('LAST_ORG_ADMIN');
  });

  it('two concurrent accepts produce one set of grants and one org', async () => {
    const s = slug();
    const inv = await fresh(s);
    const p = await signedIn(inv.secret);
    const results = await Promise.all([
      accept(inv.secret, p.session.headers),
      accept(inv.secret, p.session.headers),
    ]);
    expect(results.some((x) => x.status === 200)).toBe(true);
    expect(await written(inv.id, p.user.id, s)).toMatchObject({
      memberships: 1,
      grants: 1,
      orgs: 1,
    });
  });

  it('takes the next suffix when the slug is taken in between, and audits it', async () => {
    const s = slug();
    const inv = await fresh(s);
    const p = await signedIn(inv.secret);
    await makeOrg(f(), { slug: s });
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    const [org] = await rowsOf(r, 'SELECT id FROM orgs WHERE slug = ?', [`${s}-2`]);
    expect(org).toBeDefined();
    const [audit] = await rowsOf(
      r,
      `SELECT detail FROM audit_log WHERE action = 'idp.provision_accept' AND target_id = ?`,
      [inv.id],
    );
    expect(String(audit?.detail)).toContain('"suffix":2');
  });

  it('a lost race on the gate update writes no org, entitlement or billing rows', async () => {
    const s = slug();
    const inv = await fresh(s);
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `CREATE TRIGGER test_lost BEFORE UPDATE ON platform_invitations BEGIN SELECT RAISE(IGNORE); END`,
    );
    const res = await accept(inv.secret, p.session.headers);
    await run(r.h.env.DB, 'DROP TRIGGER test_lost');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await written(inv.id, p.user.id, s)).toEqual(NOTHING);
    for (const t of ['org_entitlements', 'billing_accounts', 'billing_subscriptions'])
      expect(
        await rowsOf(r, `SELECT 1 FROM ${t} WHERE org_id NOT IN (SELECT id FROM orgs)`),
      ).toHaveLength(0);
  });

  it('a failure inside the batch leaves nothing written', async () => {
    const s = slug();
    const inv = await fresh(s);
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `CREATE TRIGGER test_fail BEFORE INSERT ON org_memberships BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    await expectProblem(await accept(inv.secret, p.session.headers), 500, 'INTERNAL');
    await run(r.h.env.DB, 'DROP TRIGGER test_fail');
    expect(await written(inv.id, p.user.id, s)).toEqual(NOTHING);
  });
});
