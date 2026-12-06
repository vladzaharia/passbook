import { describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { adminRemovalOwed, adminRemovalStep } from './drain-admins.ts';
import { f, installOpsRig, rig } from './ops-test-fixtures.ts';
import type { IdpRpc } from './types.ts';

installOpsRig();

describe('adminRemovalStep', () => {
  it('stops retrying a permanent refusal: one call, still added, none in the next window', async () => {
    const db = rig.h.env.DB;
    const user = await makeUser(f());
    const grant = f().ids.id();
    await run(
      db,
      "INSERT INTO auth_identities (provider, subject, user_id, created_at) VALUES ('pocketid', ?, ?, 0)",
      [`sub-${user.id}`, user.id],
    );
    await run(
      db,
      `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at, revoked_at, revoked_by, idp_group)
       VALUES (?, ?, 'platform_admin', ?, 0, 1, ?, 'added')`,
      [grant, user.id, user.id, user.id],
    );
    let calls = 0;
    const rpc = {
      setProtectedMember: async () => {
        calls++;
        throw new Error('IDP_REFUSED: group_locked');
      },
    } as unknown as IdpRpc;
    const env = {
      ctx: createJobContext(rig.h.env, 'idp.test', { clock: rig.h.clock }),
      rpc,
      runId: 'r',
      dry: false,
      blocked: new Set<string>(),
      members: true,
      renew: async () => {},
    };
    expect(await adminRemovalOwed(db)).toBe(true);
    await adminRemovalStep(env);
    expect(calls).toBe(1);
    const mark = () =>
      first<{ idp_group: string }>(db, 'SELECT idp_group FROM platform_role_grants WHERE id = ?', [
        grant,
      ]);
    expect((await mark())?.idp_group).toBe('added');
    expect(await adminRemovalOwed(db)).toBe(false);
    rig.h.clock.advance(700_000);
    await adminRemovalStep(env);
    expect(calls).toBe(1);
    expect((await mark())?.idp_group).toBe('added');
  });
});
