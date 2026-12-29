import { describe, expect, it } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createUser } from '../auth/account-claims.ts';
import { resolveSession } from '../auth/sessions.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import {
  authorizeDelegation,
  delegateRequest,
  redeemDelegation,
  revokeDelegation,
} from './delegation.ts';
import { delegationGuard } from './repo-delegation.ts';
import { prepareRelationshipRequests } from './repo-requests.ts';
import {
  enrollTestProfile,
  inviteBeneficiary,
  linkBeneficiary,
  previewSeat,
} from './service-relationships.ts';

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
    const { ctx, owner, guest, pass, request, prepare } = await fixture('test');
    const db = ctx.env.DB;
    expect(
      await first(db, 'SELECT id FROM profile_relationships WHERE pass_id = ?', [pass.id]),
    ).toBeNull();
    const self = { ...request, beneficiarySlot: 'self' };
    await expect(linkBeneficiary(ctx, guest.session, pass.id, self, prepare)).rejects.toMatchObject(
      { status: 403 },
    );
    await enrollTestProfile(ctx, owner.session, pass.id, {
      expectedUserId: owner.user.id,
      optIn: true,
    });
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
    await enrollTestProfile(ctx, guest.session, pass.id, {
      expectedUserId: guest.user.id,
      invitation: invitation.invitation,
      optIn: true,
    });
    const second = await linkBeneficiary(ctx, guest.session, pass.id, input, prepare);
    expect(second.relationshipId).not.toBe(firstLink.relationshipId);
    await expect(
      linkBeneficiary(ctx, guest.session, pass.id, input, prepare),
    ).rejects.toMatchObject({ status: 404 });
    expect(
      await first(
        db,
        `SELECT COUNT(DISTINCT l.test_person_id) AS n FROM profile_relationships r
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

  it('refuses Live invitations and beneficiary links without writing', async () => {
    const { ctx, owner, pass, request, prepare } = await fixture('live');
    const linksBefore = await first(ctx.env.DB, 'SELECT COUNT(*) AS n FROM subject_links');
    await expect(
      inviteBeneficiary(ctx, owner.session, pass.id, { ...request, beneficiarySlot: 'seat-2' }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(
      linkBeneficiary(
        ctx,
        owner.session,
        pass.id,
        { ...request, beneficiarySlot: 'self' },
        prepare,
      ),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    for (const table of ['beneficiary_invites', 'profile_relationships']) {
      expect(
        await first(ctx.env.DB, `SELECT COUNT(*) AS n FROM ${table} WHERE pass_id = ?`, [pass.id]),
      ).toEqual({ n: 0 });
    }
    expect(await first(ctx.env.DB, 'SELECT COUNT(*) AS n FROM subject_links')).toEqual(linksBefore);
  });

  it('isolates Test profiles and requires explicit enrollment before claiming', async () => {
    const { ctx, owner, guest, pass, request, prepare } = await fixture('test');
    const input = { ...request, beneficiarySlot: 'self' };
    await expect(
      linkBeneficiary(ctx, owner.session, pass.id, input, prepare),
    ).rejects.toMatchObject({ status: 403 });
    await enrollTestProfile(ctx, owner.session, pass.id, {
      expectedUserId: owner.user.id,
      optIn: true,
    });
    const policyId = ctx.ids.id();
    const terms = JSON.stringify({
      policyId,
      version: 1,
      familyId: 'member',
      recipientId: 'gym',
      recipient: 'Gym',
      audienceId: 'staff',
      audience: 'Staff',
      action: 'check_in',
      beneficiary: 'pass_beneficiary',
      assurance: 'self',
      use: 'once',
      channel: 'staff_view',
      durationSeconds: 3600,
      history: 'none',
      datePolicy: {
        ruleId: 'civil',
        version: 1,
        timeZone: 'America/Los_Angeles',
        jurisdiction: 'US-WA',
      },
      retention: 'Until the visit',
      updates: 'reauthorize',
      alternative: 'Staff review',
      allowedAskAt: ['when_added'],
      allowedRequired: [true],
      purpose: 'day_pass_eligibility',
      outputs: ['age_range'],
    });
    await run(
      ctx.env.DB,
      `INSERT INTO profile_sharing_policies
      (org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
      VALUES (?, 'test', ?, 1, ?, ?, ?)`,
      [pass.orgId, policyId, terms, owner.user.id, ctx.clock.now()],
    );
    await run(
      ctx.env.DB,
      `INSERT INTO pass_profile_policies
      (id,org_id,mode,pass_id,release_id,policy_id,policy_version,family_id,action,required,ask_at,terms_json,created_at)
      VALUES (?, ?, 'test', ?, ?, ?, 1, 'member', 'check_in', 1, 'when_added', ?, ?)`,
      [ctx.ids.id(), pass.orgId, pass.id, pass.releaseId, policyId, terms, ctx.clock.now()],
    );
    const invitation = await inviteBeneficiary(ctx, owner.session, pass.id, {
      ...request,
      beneficiarySlot: 'seat-review',
    });
    const seatPreview = await previewSeat(ctx, guest.session, {
      expectedUserId: guest.user.id,
      invitation: invitation.invitation,
    });
    expect(seatPreview.conditions).toMatchObject([{ recipient: 'Gym', askAt: 'when_added' }]);
    expect(JSON.stringify(seatPreview)).not.toContain(owner.user.id);
    expect(JSON.stringify(seatPreview)).not.toContain(invitation.invitation);
    const linked = await linkBeneficiary(ctx, owner.session, pass.id, input, prepare);
    expect(
      await first(
        ctx.env.DB,
        'SELECT relationship_id, state FROM profile_requests WHERE pass_id = ?',
        [pass.id],
      ),
    ).toEqual({ relationship_id: linked.relationshipId, state: 'pending' });
    const attached = await first<{ id: string }>(
      ctx.env.DB,
      'SELECT id FROM profile_requests WHERE pass_id = ?',
      [pass.id],
    );
    if (!attached) throw new Error('Missing request');
    const issue = async (action: 'preview' | 'accept') => {
      const invite = await delegateRequest(ctx, owner.session, pass.id, {
        expectedUserId: owner.user.id,
        requestId: attached.id,
        action,
        expiresAt: ctx.clock.now() + 60_000,
      });
      return redeemDelegation(ctx, guest.session, pass.id, {
        expectedUserId: guest.user.id,
        invitation: invite.invitation,
      });
    };
    const preview = await issue('preview');
    await authorizeDelegation(ctx, guest.session, pass.id, preview.id, 'preview', false);
    await expect(
      authorizeDelegation(ctx, guest.session, pass.id, preview.id, 'accept', true),
    ).rejects.toMatchObject({ status: 404 });
    const decision = await issue('accept');
    const approved = await authorizeDelegation(
      ctx,
      guest.session,
      pass.id,
      decision.id,
      'accept',
      true,
    );
    const proof = delegationGuard(
      guest.session,
      approved,
      'accept',
      ctx.clock.now() + 60_000,
      true,
    );
    expect(await first(ctx.env.DB, `SELECT 1 WHERE ${proof.sql}`, proof.params)).toBeNull();
    await revokeDelegation(ctx, owner.session, pass.id, decision.id, {
      expectedUserId: owner.user.id,
      revision: decision.revision,
    });
    await expect(
      authorizeDelegation(ctx, guest.session, pass.id, decision.id, 'accept', true),
    ).rejects.toMatchObject({ status: 404 });
    const row = await first(
      ctx.env.DB,
      `SELECT l.person_id, t.user_id, t.recovery_epoch
       FROM subject_links l JOIN test_people t ON t.id = l.test_person_id WHERE t.user_id = ?`,
      [owner.user.id],
    );
    expect(row).toMatchObject({ person_id: null, user_id: owner.user.id, recovery_epoch: 1 });
  });

  it('rolls back a claim when the account changes after the first read', async () => {
    const { ctx, owner, pass, request } = await fixture('test');
    await enrollTestProfile(ctx, owner.session, pass.id, {
      expectedUserId: owner.user.id,
      optIn: true,
    });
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
