import { describe, expect, it } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createUser } from '../auth/account-claims.ts';
import { resolveSession } from '../auth/sessions.ts';
import { tagsByPass } from '../me/repo-tags.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { eligibleCarrierBinding } from './repo.ts';
import { claim, commission, handoff, issue } from './service.ts';

async function fixture() {
  const f = await tagFixture({ releases: true });
  const { kit } = f;
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tenant = await f.org();
  const authority = await tenant.authority('test');
  const orgId = tenant.org.id;
  const tagId = ctx.ids.id();
  const ref = 'a'.repeat(64);
  await run(
    db,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?, 'test', ?, 'uid','AAAA',?)`,
    [tagId, orgId, ref, ctx.clock.now()],
  );
  const stock = { tagId, lotId: ctx.ids.id(), condition: 'verified_stock' as const };
  const account = async () => {
    const user = await createUser(ctx, `${ctx.ids.id()}@example.test`, null);
    await run(
      db,
      "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
      [user.primary_email, user.id, ctx.clock.now()],
    );
    const token = await makeSession(kit.fx, {
      userId: user.id,
      roles: ['user'],
      amr: 'oidc',
      authTime: ctx.clock.now(),
    });
    const session = await resolveSession(ctx.env, kit.clock, token.cookieValue);
    if (!session) throw new Error('Missing session');
    return { user, session };
  };
  return { ctx, kit, db, orgId, authority, stock, account, f };
}

describe('exclusive Test carrier custody', () => {
  it('requires a verified beneficiary and consumes the handoff once under competition', async () => {
    const { ctx, kit, db, orgId, authority, stock, account } = await fixture();
    const owner = await account();
    const other = await account();
    const pass = await kit.pass({ orgId, mode: 'test', holderEmail: owner.user.primary_email });
    const expectedUserId = owner.user.id;
    await enrollTestProfile(ctx, owner.session, pass.id, { expectedUserId, optIn: true });
    const linked = await linkBeneficiary(
      ctx,
      owner.session,
      pass.id,
      {
        expectedUserId,
        mode: 'test',
        ownerGeneration: pass.ownerGeneration,
        beneficiarySlot: 'self',
      },
      prepareRelationshipRequests,
    );
    const { carrierId } = await commission(ctx, authority, stock);
    const invite = await handoff(ctx, authority, {
      carrierId,
      passId: pass.id,
      expectedGeneration: 0,
      relationshipId: linked.relationshipId,
    });
    await expect(
      claim(ctx, other.session, pass.id, {
        expectedUserId: other.user.id,
        handoff: invite.handoff,
      }),
    ).rejects.toMatchObject({ status: 404 });
    const redeem = () =>
      claim(ctx, owner.session, pass.id, { expectedUserId, handoff: invite.handoff });
    const results = await Promise.allSettled([redeem(), redeem()]);
    expect(results.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(
      await first(
        db,
        'SELECT COUNT(*) AS n FROM carrier_assignments WHERE carrier_id = ? AND closed_at IS NULL',
        [carrierId],
      ),
    ).toEqual({ n: 1 });
    const passes = [{ id: pass.id, org_id: orgId, mode: 'test' as const }];
    expect(
      (await tagsByPass(db, expectedUserId, passes, ctx.clock.now())).get(pass.id),
    ).toMatchObject([{ id: stock.tagId }]);
    expect((await tagsByPass(db, other.user.id, passes, ctx.clock.now())).size).toBe(0);
    await run(db, 'INSERT INTO pass_attach_blocks(pass_id,user_id,created_at) VALUES (?,?,?)', [
      pass.id,
      expectedUserId,
      ctx.clock.now(),
    ]);
    await run(db, 'UPDATE passes SET owner_user_id = NULL WHERE id = ?', [pass.id]);
    expect(
      await first(db, 'SELECT state FROM credential_bindings WHERE pass_id = ?', [pass.id]),
    ).toEqual({ state: 'ended' });
    expect((await tagsByPass(db, expectedUserId, passes, ctx.clock.now())).size).toBe(0);
  });

  it.each(['bearer', 'loan'] as const)(
    'limits a %s to one anonymous pass and denies at expiry',
    async (kind) => {
      const { ctx, kit, db, orgId, authority, stock } = await fixture();
      const pass = await kit.pass({ orgId, mode: 'test' });
      const { carrierId } = await commission(ctx, authority, stock);
      const expiresAt = ctx.clock.now() + 60_000;
      const req = { carrierId, expectedGeneration: 0, passId: pass.id, kind, expiresAt };
      const assigned = await issue(ctx, authority, req);
      await expect(issue(ctx, authority, req)).rejects.toMatchObject({ status: 404 });
      const env = await first<{ id: string }>(
        db,
        'SELECT id FROM carrier_environments WHERE carrier_id = ?',
        [carrierId],
      );
      if (!env) throw new Error('Missing environment');
      expect(await eligibleCarrierBinding(db, orgId, 'test', env.id, expiresAt - 1)).toMatchObject({
        passId: pass.id,
        bindingId: assigned.bindingId,
      });
      expect(await eligibleCarrierBinding(db, orgId, 'test', env.id, expiresAt)).toBeNull();
      expect(await eligibleCarrierBinding(db, orgId, 'live', env.id, expiresAt - 1)).toBeNull();
      expect(
        await eligibleCarrierBinding(db, ctx.ids.id(), 'test', env.id, expiresAt - 1),
      ).toBeNull();
    },
  );

  it('quarantines unknown stock and rejects cross-tenant and Live writes', async () => {
    const { ctx, kit, orgId, authority, stock, f } = await fixture();
    const other = await f.org();
    await expect(commission(ctx, await other.authority('test'), stock)).rejects.toMatchObject({
      status: 404,
    });
    await expect(commission(ctx, { ...authority, mode: 'live' }, stock)).rejects.toMatchObject({
      status: 403,
    });
    const { carrierId, state } = await commission(ctx, authority, {
      ...stock,
      condition: 'unknown',
    });
    expect(state).toBe('quarantined');
    const pass = await kit.pass({ orgId, mode: 'test' });
    await expect(
      issue(ctx, authority, {
        carrierId,
        passId: pass.id,
        expectedGeneration: 0,
        kind: 'loan',
        expiresAt: ctx.clock.now() + 60_000,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(commission(ctx, authority, stock)).rejects.toMatchObject({ status: 409 });
  });
});
