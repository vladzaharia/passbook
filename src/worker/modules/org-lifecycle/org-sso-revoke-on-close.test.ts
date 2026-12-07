import { beforeAll, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all } from '../../platform/db.ts';
import { setOrgStatus } from '../orgs/service.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { populateOrg } from './lifecycle-test-fixtures.ts';
import { closeOrg } from './service.ts';

const actor = { type: 'system' as const, id: null };
let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

async function twoOrgSessions(label: string) {
  const { fx } = rk.kit;
  const a = await populateOrg(rk, `${label}-a`);
  const b = await populateOrg(rk, `${label}-b`);
  const user = await makeUser(fx);
  await makeSession(fx, { userId: user.id, amr: 'org_sso', scopeOrg: a.orgId });
  await makeSession(fx, { userId: user.id, amr: 'org_sso', scopeOrg: b.orgId });
  const revoked = async () =>
    new Set(
      (
        await all<{ id: string }>(
          rk.kit.env.DB,
          'SELECT scope_org_id AS id FROM sessions WHERE user_id = ? AND amr = ? AND revoked_at IS NOT NULL',
          [user.id, 'org_sso'],
        )
      ).map((r) => r.id),
    );
  return { a, b, revoked };
}

describe('org sign-on sessions when the org leaves active', () => {
  it('a suspend revokes the org sessions and no other org', async () => {
    const t = await twoOrgSessions('susp');
    const admin = await rk.platform();
    await setOrgStatus(rk.kit.ctx, actor, t.a.orgId, 'suspended', admin);
    const gone = await t.revoked();
    expect(gone.has(t.a.orgId)).toBe(true);
    expect(gone.has(t.b.orgId)).toBe(false);
  });

  it('a close revokes the org sessions and no other org', async () => {
    const t = await twoOrgSessions('close');
    await closeOrg(rk.kit.ctx, actor, t.a.orgId, { kind: 'platform', ...(await rk.platform()) });
    const gone = await t.revoked();
    expect(gone.has(t.a.orgId)).toBe(true);
    expect(gone.has(t.b.orgId)).toBe(false);
  });
});
