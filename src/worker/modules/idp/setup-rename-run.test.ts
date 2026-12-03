import { afterEach, describe, expect, it } from 'vitest';
import { makeApiKey } from '../../../../test/helpers/index.ts';
import { f } from './ops-test-fixtures.ts';
import {
  admin,
  idsOf,
  installSetupRig,
  opOf,
  read,
  rig,
  runNext,
  SETUP,
  setupOnce,
  start,
} from './setup-test-fixtures.ts';
import type { GroupPlanRow, PlaceCtx } from './types.ts';

installSetupRig();

const PLAN: GroupPlanRow[] = [
  { role: 'users', name: 'passbook_users', action: 'rename', from: 'wallet_users' },
];

/** The fake binding with a planned rename in its status; the place calls are recorded. */
function planRename(signed: boolean): PlaceCtx[] {
  const env = rig.h.env as unknown as Record<string, string>;
  env.OIDC_USER_GROUP = signed ? 'wallet_users,passbook_users' : 'wallet_users';
  const status = rig.idp.setupStatus.bind(rig.idp);
  rig.idp.setupStatus = async (opts) => ({ ...(await status(opts)), groupPlan: PLAN });
  const calls: PlaceCtx[] = [];
  const place = rig.idp.placeRoleGroups.bind(rig.idp);
  rig.idp.placeRoleGroups = async (ctx: PlaceCtx) => {
    calls.push(ctx);
    return place(ctx);
  };
  restore = () => {
    rig.idp.setupStatus = status;
    rig.idp.placeRoleGroups = place;
    delete env.OIDC_USER_GROUP;
  };
  return calls;
}
let restore = () => {};
afterEach(() => restore());

describe('setup with a planned group rename', () => {
  it('asks for the rename when a signed-in person applies', async () => {
    const calls = planRename(true);
    const a = await admin();
    const op = await opOf(await start(SETUP, 'POST', a.headers, { dryRun: false }));
    await runNext(op);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]?.rename).toBe(true);
  });

  it('never sends rename for a Platform key and leaves the groups step to a person', async () => {
    const calls = planRename(true);
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:settings'],
      expiresAt: rig.h.clock.now() + 30 * 86_400_000,
      ipAllow: ['198.51.100.0/24'],
    });
    const headers = { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
    const op = await opOf(
      await start(SETUP, 'POST', headers, { dryRun: false, items: ['groups', 'client_groups'] }),
    );
    await runNext(op);
    expect(calls).toEqual([]);
    expect(idsOf(await read(op.id, headers))).toMatchObject({ groups: 'person' });
  });

  it('stops with no rename when sign-in lacks the new name', async () => {
    const calls = planRename(false);
    const { done } = await setupOnce({ dryRun: false });
    expect(done.error).toMatchObject({ code: 'IDP_SETUP_GROUP_RENAME', step: 'groups' });
    expect(calls).toEqual([]);
  });
});
