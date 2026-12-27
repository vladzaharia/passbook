import { describe, expect, it } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createUser } from '../auth/account-claims.ts';
import { resolveSession } from '../auth/sessions.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import { enrollTestProfile, inviteBeneficiary, linkBeneficiary } from './service-relationships.ts';

async function fixture(mode: 'live' | 'test' = 'live') {
  const kit = await setupKit();
  const ctx = kit.ctx;
  const signIn = async () => {
    const user = await createUser(ctx, `${ctx.ids.id()}@example.test`, null);
    await run(
      ctx.env.DB,
      "INSERT INTO user_emails(email, user_id, verified_via, verified_at) VALUES (?, ?, 'oidc', ?)",
      [user.primary_email, user.id, ctx.clock.now()],
    );
    const token = await makeSession(kit.fx, {
      userId: user.id,
      roles: ['user'],
      amr: 'oidc',
      authTime: ctx.clock.now(),
    });
    const session = await resolveSession(ctx.env, kit.clock, token.cookieValue);
    if (!session) throw new Error('Missing account');
    return { user, session };
  };
  const owner = await signIn();
  const guest = await signIn();
  const pass = await kit.pass({ mode, holderEmail: owner.user.primary_email });
  const request = { mode, ownerGeneration: pass.ownerGeneration, expectedUserId: owner.user.id };
  const prepare = prepareRelationshipRequests;
  return { ctx, kit, owner, guest, pass, request, prepare };
}

describe('private pass beneficiaries', () => {
  it('does not adopt an email or pass owner and requires a distinct signed-in claimant for a seat', async () => {
    const { ctx, owner, guest, pass, request, prepare } = await fixture();
    const db = ctx.env.DB;
    expect(
      await first(db, 'SELECT id FROM profile_relationships WHERE pass_id = ?', [pass.id]),
    ).toBeNull();
    const self = { ...request, beneficiarySlot: 'self' };
    await expect(linkBeneficiary(ctx, guest.session, pass.id, self, prepare)).rejects.toMatchObject(
      { status: 403 },
    );
    const firstLink = await linkBeneficiary(ctx, owner.session, pass.id, self, prepare);
    expect(firstLink.relationshipGeneration).toBe(1);
    const invitation = await inviteBeneficiary(ctx, owner.session, pass.id, {
      ...request,
      beneficiarySlot: 'seat-2',
    });
    const input = {
      ...request,
      expectedUserId: guest.user.id,
      beneficiarySlot: 'seat-2',
      invitation: invitation.invitation,
    };
    const second = await linkBeneficiary(ctx, guest.session, pass.id, input, prepare);
    expect(second.relationshipId).not.toBe(firstLink.relationshipId);
    await expect(
      linkBeneficiary(ctx, guest.session, pass.id, input, prepare),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await first(
        db,
        `SELECT COUNT(DISTINCT l.person_id) AS n FROM profile_relationships r
       JOIN subject_links l ON l.id = r.subject_link_id WHERE r.pass_id = ? AND r.ended_at IS NULL`,
        [pass.id],
      ),
    ).toEqual({ n: 2 });
    await run(db, 'INSERT INTO pass_attach_blocks (pass_id,user_id,created_at) VALUES (?,?,?)', [
      pass.id,
      owner.user.id,
      ctx.clock.now(),
    ]);
    await run(db, 'UPDATE passes SET owner_user_id = NULL WHERE id = ?', [pass.id]);
    expect(
      await first(
        db,
        'SELECT COUNT(*) AS n FROM profile_relationships WHERE pass_id=? AND ended_at IS NULL',
        [pass.id],
      ),
    ).toEqual({ n: 0 });
  });

  it('isolates Test profiles and requires explicit enrollment before claiming', async () => {
    const { ctx, owner, pass, request, prepare } = await fixture('test');
    const input = { ...request, beneficiarySlot: 'self' };
    await expect(
      linkBeneficiary(ctx, owner.session, pass.id, input, prepare),
    ).rejects.toMatchObject({ status: 403 });
    await enrollTestProfile(ctx, owner.session, pass.id, {
      expectedUserId: owner.user.id,
      optIn: true,
    });
    const policyId = ctx.ids.id();
    await run(
      ctx.env.DB,
      `INSERT INTO profile_sharing_policies
      (org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
      VALUES (?, 'test', ?, 1, ?, ?, ?)`,
      [
        pass.orgId,
        policyId,
        JSON.stringify({ policyId, version: 1 }),
        owner.user.id,
        ctx.clock.now(),
      ],
    );
    await run(
      ctx.env.DB,
      `INSERT INTO pass_profile_policies
      (id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at)
      VALUES (?, ?, 'test', ?, ?, ?, 1, 'member', 'check_in', 1, 'when_added', '{}', ?)`,
      [ctx.ids.id(), pass.orgId, pass.id, pass.releaseId, policyId, ctx.clock.now()],
    );
    const linked = await linkBeneficiary(ctx, owner.session, pass.id, input, prepare);
    expect(
      await first(
        ctx.env.DB,
        'SELECT relationship_id, state FROM profile_requests WHERE pass_id = ?',
        [pass.id],
      ),
    ).toEqual({ relationship_id: linked.relationshipId, state: 'pending' });
    const row = await first(
      ctx.env.DB,
      `SELECT l.person_id, t.user_id, t.recovery_epoch
       FROM subject_links l JOIN test_people t ON t.id = l.test_person_id WHERE t.user_id = ?`,
      [owner.user.id],
    );
    expect(row).toMatchObject({ person_id: null, user_id: owner.user.id, recovery_epoch: 1 });
  });

  it('rolls back a claim when the account changes after the first read', async () => {
    const { ctx, owner, pass, request } = await fixture();
    const prepare = async () => {
      await run(ctx.env.DB, "UPDATE users SET status = 'disabled' WHERE id = ?", [owner.user.id]);
      await run(ctx.env.DB, "UPDATE users SET status = 'active' WHERE id = ?", [owner.user.id]);
      return { checks: [], write: () => {} };
    };
    await expect(
      linkBeneficiary(
        ctx,
        owner.session,
        pass.id,
        { ...request, beneficiarySlot: 'self' },
        prepare,
      ),
    ).rejects.toBeDefined();
    expect(
      await first(ctx.env.DB, 'SELECT 1 FROM profile_relationships WHERE pass_id = ?', [pass.id]),
    ).toBeNull();
  });
});
