import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { orgManager } from '../../../../test/helpers/org-writes.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { closeSandbox } from '../developer/repo-grants.ts';
import { deleteSandbox } from '../developer/repo-grants-reset.ts';
import { lapsePersonalOrg } from '../orgs/personal-lapse.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { closeOrg } from './service.ts';

// Each way an org leaves active ends its org sign-on sessions in the same batch, and no other org's.

const actor = { type: 'system' as const, id: null };
let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
}, 30_000);

async function ssoSessions(orgId: string, otherOrgId: string) {
  const { fx, env } = rk.kit;
  const user = await makeUser(fx);
  await makeSession(fx, { userId: user.id, amr: 'org_sso', scopeOrg: orgId });
  await makeSession(fx, { userId: user.id, amr: 'org_sso', scopeOrg: otherOrgId });
  return async (id: string) =>
    (
      await first<{ revoked_at: number | null }>(
        env.DB,
        'SELECT revoked_at FROM sessions WHERE user_id = ? AND scope_org_id = ?',
        [user.id, id],
      )
    )?.revoked_at ?? null;
}

describe('org sign-on sessions end with every move out of active', () => {
  it('an org admin closing her own org', async () => {
    const { kit } = rk;
    const org = await makeOrg(kit.fx);
    const other = await makeOrg(kit.fx);
    const authority = await orgManager(kit.fx, kit.ctx, org.id);
    const revokedAt = await ssoSessions(org.id, other.id);
    await closeOrg(kit.ctx, actor, org.id, { kind: 'owner', authority }, org.slug);
    expect(await revokedAt(org.id)).not.toBeNull();
    expect(await revokedAt(other.id)).toBeNull();
  });

  it('a lapsed personal entitlement suspending the personal org', async () => {
    const { kit } = rk;
    const owner = await makeUser(kit.fx);
    const org = await makeOrg(kit.fx, { personalUserId: owner.id });
    const other = await makeOrg(kit.fx);
    const revokedAt = await ssoSessions(org.id, other.id);
    expect(await lapsePersonalOrg(kit.ctx, owner.id)).toBe(true);
    expect(await revokedAt(org.id)).not.toBeNull();
    expect(await revokedAt(other.id)).toBeNull();
  });

  it('a developer sandbox closing', async () => {
    const { kit } = rk;
    const dev = await makeOrg(kit.fx, { kind: 'developer' });
    const other = await makeOrg(kit.fx);
    const revokedAt = await ssoSessions(dev.id, other.id);
    expect(await closeSandbox(kit.ctx, dev.id)).toBe(true);
    expect(await revokedAt(dev.id)).not.toBeNull();
    expect(await revokedAt(other.id)).toBeNull();
  });

  it('a developer sandbox being deleted', async () => {
    const { kit } = rk;
    const dev = await makeOrg(kit.fx, { kind: 'developer' });
    const other = await makeOrg(kit.fx);
    const user = await makeUser(kit.fx);
    const strong = await makeSession(kit.fx, { userId: user.id });
    const sandboxId = kit.fx.ids.id();
    await run(
      kit.env.DB,
      'INSERT INTO developer_sandboxes (id, org_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      [sandboxId, dev.id, user.id, kit.clock.now()],
    );
    const revokedAt = await ssoSessions(dev.id, other.id);
    await deleteSandbox(
      kit.ctx,
      { id: sandboxId, orgId: dev.id },
      { userId: user.id, sessionIdHash: await sha256Hex(strong.cookieValue) },
    );
    expect(await revokedAt(dev.id)).not.toBeNull();
    expect(await revokedAt(other.id)).toBeNull();
  });
});
