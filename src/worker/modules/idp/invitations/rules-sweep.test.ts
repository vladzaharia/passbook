import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeOrg } from '../../../../../test/helpers/index.ts';
import { all, run } from '../../../platform/db.ts';
import {
  challenge,
  memberInvite,
  person,
  post,
  type Rig,
  rig,
  teardown,
} from './invitations-test-fixtures.ts';
import { customGroup } from './platform-test-fixtures.ts';

let r: Rig;
const fx = () => fixtures(r.h.env, r.h.clock);
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

/** A live rule on an adopted group the binding lists as not delegable. */
async function closedRule(orgId = r.orgId): Promise<{ key: string; id: string; userId: string }> {
  const key = `c${fx().ids.id().replaceAll('-', '')}`.slice(0, 40);
  const { user } = await person(r, 'owner@agency.test');
  const id = fx().ids.id();
  await run(
    r.h.env.DB,
    "INSERT INTO idp_groups (key, kind, friendly_name, created_at) VALUES (?, 'adopted', 'Staff', ?)",
    [key, r.h.clock.now()],
  );
  await run(
    r.h.env.DB,
    'INSERT INTO idp_group_rules (id, group_key, org_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
    [id, key, orgId, user.id, r.h.clock.now()],
  );
  r.idp.groupStore.set(key, {
    kind: 'adopted',
    name: 'staff',
    friendlyName: 'Staff',
    otherClients: 1,
    delegable: false,
  });
  return { key, id, userId: user.id };
}

async function expectEnded(c: { key: string; id: string; userId: string }) {
  const rows = await all<{ ended_at: number | null; ended_by: string | null }>(
    r.h.env.DB,
    'SELECT ended_at, ended_by FROM idp_group_rules WHERE id = ?',
    [c.id],
  );
  expect(rows[0]?.ended_at).not.toBeNull();
  expect(rows[0]?.ended_by).toBe(c.userId);
  const audit = await all(
    r.h.env.DB,
    "SELECT 1 FROM audit_log WHERE action = 'idp.group_rule' AND target_id = ? AND actor_type = 'system'",
    [c.key],
  );
  expect(audit).toHaveLength(1);
}

describe('invitation paths end rules on a group that is no longer delegable', () => {
  it('on setup', async () => {
    const c = await closedRule();
    const invite = await memberInvite(r, 'agent@agency.test');
    expect((await post(r, '/setup', challenge(invite.secret))).status).toBe(200);
    await expectEnded(c);
  });

  it('on claim-existing', async () => {
    const c = await closedRule();
    r.idp.addAccount('sub-sweep', { email: r.addr('agent@agency.test'), emailVerified: true });
    const invite = await memberInvite(r, 'agent@agency.test');
    expect((await post(r, '/claim-existing', challenge(invite.secret))).status).toBe(200);
    await expectEnded(c);
  });

  /** A live rule on a group PassBook made, in the same org. */
  async function customRule(userId: string): Promise<string> {
    const key = await customGroup(r);
    await run(
      r.h.env.DB,
      'INSERT INTO idp_group_rules (id, group_key, org_id, created_by, created_at) VALUES (?, ?, ?, ?, ?)',
      [fx().ids.id(), key, r.orgId, userId, r.h.clock.now()],
    );
    return key;
  }

  it('drops adopted groups from the signup when the listing cannot be read, keeps custom ones', async () => {
    const c = await closedRule();
    const mine = await customRule(c.userId);
    r.idp.failNext('IDP_UPSTREAM', 'groups');
    const invite = await memberInvite(r, 'agent2@agency.test');
    expect((await post(r, '/setup', challenge(invite.secret))).status).toBe(200);
    const targets = [...r.idp.signups.values()].flatMap((t) => t.targets);
    expect(targets).toContain(`g:${mine}`);
    expect(targets).not.toContain(`g:${c.key}`);
    const rows = await all<{ ended_at: number | null }>(
      r.h.env.DB,
      'SELECT ended_at FROM idp_group_rules WHERE id = ?',
      [c.id],
    );
    expect(rows[0]?.ended_at).toBeNull();
  });

  it('drops adopted groups from the claim when the listing cannot be read, keeps custom ones', async () => {
    const c = await closedRule();
    const mine = await customRule(c.userId);
    r.idp.addAccount('sub-fail', { email: r.addr('agent4@agency.test'), emailVerified: true });
    r.idp.failNext('IDP_UPSTREAM', 'groups');
    const invite = await memberInvite(r, 'agent4@agency.test');
    expect((await post(r, '/claim-existing', challenge(invite.secret))).status).toBe(200);
    const held = r.idp.accounts.get('sub-fail')?.roles;
    expect(held?.has(`g:${mine}`)).toBe(true);
    expect(held?.has(`g:${c.key}`)).toBe(false);
  });

  it('reads no listing when no rule is live', async () => {
    await run(
      r.h.env.DB,
      'UPDATE idp_group_rules SET ended_at = ?, ended_by = created_by WHERE ended_at IS NULL',
      [r.h.clock.now()],
    );
    const invite = await memberInvite(r, 'agent3@agency.test');
    r.idp.log.length = 0;
    expect((await post(r, '/setup', challenge(invite.secret))).status).toBe(200);
    expect(r.idp.log).not.toContain('groups');
  });

  it('reads no listing for an invite without rules while another org holds an adopted rule', async () => {
    await closedRule((await makeOrg(fx())).id);
    const invite = await memberInvite(r, 'agent5@agency.test');
    r.idp.log.length = 0;
    expect((await post(r, '/setup', challenge(invite.secret))).status).toBe(200);
    expect(r.idp.log).not.toContain('groups');
  });
});
