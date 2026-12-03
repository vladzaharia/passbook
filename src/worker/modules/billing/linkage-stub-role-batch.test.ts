import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { all, batch, run, stmt } from '../../platform/db.ts';
import { f } from '../api-keys/test-kit.ts';
import { type Rig, rig, teardown } from '../idp/invitations/invitations-test-fixtures.ts';
import { isStubSlotAbort } from './linkage-guard.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const db = () => r.h.env.DB;

async function join(orgId: string, userId: string, roles: string) {
  const inv = f().ids.id();
  const now = r.h.clock.now();
  await run(
    db(),
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, orgId, `i-${inv}@x.test`, roles, f().ids.token(), now, now + 1000, now],
  );
  const id = f().ids.id();
  await run(
    db(),
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, orgId, userId, inv, roles, now],
  );
  return id;
}

/** The statements of a role replacement: revoke the old membership, invite and insert the new one, then a marker. */
function replaceRoles(orgId: string, userId: string, oldId: string, roles: string) {
  const now = r.h.clock.now() + 1;
  const inv = f().ids.id();
  return [
    stmt(db(), 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [now, oldId]),
    stmt(
      db(),
      `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [inv, orgId, 'northwind-role@x.test', roles, f().ids.token(), now, now + 1000, now],
    ),
    stmt(
      db(),
      'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [f().ids.id(), orgId, userId, inv, roles, now],
    ),
  ];
}

const active = (orgId: string, userId: string) =>
  all<{ roles: string }>(
    db(),
    'SELECT roles FROM org_memberships WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL',
    [orgId, userId],
  );

describe('a membership role change written as one raw batch', () => {
  it('aborts when it makes a Stub admin of a second Stub, leaving the old membership in place', async () => {
    const user = await makeUser(f());
    const northwind = (await makeOrg(f(), { preset: 'trial' })).id;
    const gym = (await makeOrg(f(), { preset: 'trial' })).id;
    await join(northwind, user.id, '["org_admin"]');
    const old = await join(gym, user.id, '["read_only"]');

    await expect(batch(db(), replaceRoles(gym, user.id, old, '["org_admin"]'))).rejects.toSatisfy(
      isStubSlotAbort,
    );

    expect(await active(gym, user.id)).toEqual([{ roles: '["read_only"]' }]);
    expect(
      await all(db(), 'SELECT 1 FROM org_invitations WHERE email = ?', ['northwind-role@x.test']),
    ).toEqual([]);
  });

  it('commits the same change on a paid org', async () => {
    const user = await makeUser(f());
    const northwind = (await makeOrg(f(), { preset: 'trial' })).id;
    const paid = (await makeOrg(f(), { preset: 'standard' })).id;
    await join(northwind, user.id, '["org_admin"]');
    const old = await join(paid, user.id, '["read_only"]');

    await batch(db(), replaceRoles(paid, user.id, old, '["org_admin"]'));

    expect(await active(paid, user.id)).toEqual([{ roles: '["org_admin"]' }]);
  });
});
