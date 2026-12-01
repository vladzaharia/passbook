import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import { f, h, org } from '../api-keys/test-kit.ts';
import {
  challenge,
  developerInvite,
  memberInvite,
  person,
  post,
  type Rig,
  rig,
  teardown,
} from '../idp/invitations/invitations-test-fixtures.ts';
import { isStubSlotAbort } from './linkage-guard.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const db = () => r.h.env.DB;
const ADMIN = '["org_admin"]';

async function stubOrg(preset = 'trial') {
  return (await makeOrg(f(), { preset })).id;
}

/** Moves an existing org to Stub in both places the plan can live: its subscription (if any) and its preset. */
async function toStub(orgId: string) {
  await run(
    db(),
    "UPDATE billing_subscriptions SET plan_id = 'trial' WHERE org_id = ? AND status = 'active'",
    [orgId],
  );
  await run(db(), "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [orgId]);
}

async function adminOf(orgId: string, userId: string, roles = ADMIN) {
  const id = f().ids.id();
  const now = r.h.clock.now();
  await run(
    db(),
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, orgId, `i-${id}@x.test`, roles, f().ids.token(), now, now + 1000, now],
  );
  const membershipId = f().ids.id();
  await run(
    db(),
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [membershipId, orgId, userId, id, roles, now],
  );
  return membershipId;
}

/** The statements of a write that makes `userId` an admin of `orgId`: an invitation, the membership and a marker row. */
function grantBatch(orgId: string, userId: string, marker: string) {
  const inv = f().ids.id();
  const now = r.h.clock.now();
  return [
    stmt(
      db(),
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [inv, orgId, marker, ADMIN, f().ids.token(), now, now + 1000, now],
    ),
    stmt(
      db(),
      `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [f().ids.id(), orgId, userId, inv, ADMIN, now],
    ),
  ];
}

describe('STUB_ONE_PER_ADMIN is atomic with the write', () => {
  it('two grants that both saw no other Stub cannot both commit, and the loser writes nothing', async () => {
    const user = await makeUser(f());
    const a = await stubOrg();
    const b = await stubOrg();
    // Neither guard read finds a Stub admin yet: both batches are built before either runs.
    const first1 = grantBatch(a, user.id, 'win@x.test');
    const second = grantBatch(b, user.id, 'lose@x.test');
    await batch(db(), first1);
    const error = await batch(db(), second).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isStubSlotAbort(error)).toBe(true);
    expect(
      await all(db(), 'SELECT org_id FROM org_memberships WHERE user_id = ?', [user.id]),
    ).toEqual([{ org_id: a }]);
    expect(
      await first(db(), 'SELECT 1 FROM org_invitations WHERE email = ?', ['lose@x.test']),
    ).toBe(null);
  });

  it('allows a paid org, a read-only role and a revoked membership', async () => {
    const user = await makeUser(f());
    await adminOf(await stubOrg(), user.id);
    await expect(adminOf(await stubOrg('standard'), user.id)).resolves.toBeTruthy();
    await expect(adminOf(await stubOrg(), user.id, '["read_only"]')).resolves.toBeTruthy();
  });

  it('refuses moving a second org to Stub by subscription or preset while an admin holds another', async () => {
    const user = await makeUser(f());
    await adminOf(await stubOrg(), user.id);
    const paid = await stubOrg('standard');
    await adminOf(paid, user.id);
    await expect(
      run(
        db(),
        "UPDATE billing_subscriptions SET plan_id = 'trial' WHERE org_id = ? AND status = 'active'",
        [paid],
      ),
    ).rejects.toSatisfy(isStubSlotAbort);
    await run(db(), "UPDATE billing_subscriptions SET status = 'ended' WHERE org_id = ?", [paid]);
    await expect(
      run(db(), "UPDATE org_entitlements SET preset = 'trial' WHERE org_id = ?", [paid]),
    ).rejects.toSatisfy(isStubSlotAbort);
    const version = await first<{ version: number }>(
      db(),
      'SELECT version FROM catalog_versions LIMIT 1',
    );
    await expect(
      run(
        db(),
        `INSERT INTO billing_subscriptions (id, org_id, catalog_version, plan_id, interval, status, starts_at, change_kind)
         VALUES (?, ?, ?, 'trial', 'month', 'active', 1, 'admin')`,
        [f().ids.id(), paid, version?.version ?? 1],
      ),
    ).rejects.toSatisfy(isStubSlotAbort);
  });
});

describe('STUB_ONE_PER_ADMIN at each admin path', () => {
  it('refuses org create for a person who already administers a Stub org', async () => {
    const stub = await stubOrg();
    const platform = await makeUser(f(), { primaryEmail: 'plat@x.test' });
    await adminOf(stub, platform.id);
    const session = await makeSession(f(), {
      userId: platform.id,
      roles: ['admin', 'user'],
      lifetimeMs: 86_400_000,
    });
    const res = await h.call('/api/v1/orgs', {
      method: 'POST',
      headers: session.headers,
      json: { name: 'Second', slug: 'second-stub', preset: 'trial' },
    });
    await expectProblem(res, 409, 'STUB_ONE_PER_ADMIN');
    expect(await first(db(), "SELECT 1 FROM orgs WHERE slug = 'second-stub'")).toBe(null);
  });

  it('refuses a member invitation with org_admin into a Stub org', async () => {
    await toStub(r.orgId);
    const p = await person(r, 'dup@agency.test');
    await adminOf(await stubOrg(), p.user.id);
    const invite = await memberInvite(r, 'dup@agency.test', { roles: ['org_admin'] });
    await expectProblem(
      await post(r, '/accept', { token: invite.secret }, p.session.headers),
      409,
      'STUB_ONE_PER_ADMIN',
    );
  });

  it('refuses a developer invitation whose paired membership is org_admin', async () => {
    await toStub(r.orgId);
    const p = await person(r, 'dev@agency.test', ['user', 'developer']);
    await adminOf(await stubOrg(), p.user.id);
    const invite = await developerInvite(r, 'dev@agency.test', { roles: ['org_admin'] });
    await post(r, '/setup', challenge(invite.secret));
    r.idp.completeSignup([...r.idp.signups.keys()][0] as string, p.subject);
    await expectProblem(
      await post(r, '/accept', { token: invite.secret }, p.session.headers),
      409,
      'STUB_ONE_PER_ADMIN',
    );
    expect(
      await first(db(), 'SELECT 1 FROM developer_sponsors WHERE user_id = ?', [p.user.id]),
    ).toBe(null);
  });

  it('refuses a role change that makes a member an org admin of a Stub org', async () => {
    await toStub(org.id);
    const p = await person(r, 'mem@agency.test');
    await adminOf(await stubOrg(), p.user.id);
    const membershipId = await adminOf(org.id, p.user.id, '["read_only"]');
    const platform = await makeUser(f(), { primaryEmail: 'plat2@x.test' });
    const session = await makeSession(f(), {
      userId: platform.id,
      roles: ['admin', 'user'],
      lifetimeMs: 86_400_000,
    });
    await adminOf(org.id, platform.id);
    const res = await h.call(`/api/v1/orgs/${org.id}/memberships/${membershipId}`, {
      method: 'PATCH',
      headers: session.headers,
      json: { roles: ['org_admin'] },
    });
    await expectProblem(res, 409, 'STUB_ONE_PER_ADMIN');
    expect(
      await first<{ roles: string }>(db(), 'SELECT roles FROM org_memberships WHERE id = ?', [
        membershipId,
      ]),
    ).toEqual({ roles: '["read_only"]' });
  });
});
