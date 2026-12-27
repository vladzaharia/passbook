import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { profilePrivacy, updateProfilePrivacy } from '../data-requests/service-profile.ts';
import { tagFixture } from '../nfc/tags-test-fixtures.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { profileHttp, profileOwner } from '../people/profile-test-fixtures.ts';
import { cards, claim, commission, controlCard, handoff } from './service.ts';

async function fixture(required = false) {
  const { kit, org } = await tagFixture({ releases: true });
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tenant = await org();
  const authority = await tenant.authority('test');
  const orgId = tenant.org.id;
  const a = await profileHttp(ctx);
  const guest = await profileOwner(ctx);
  for (const x of [a, guest])
    await run(
      db,
      "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
      [x.owner.primary_email, x.owner.id, ctx.clock.now()],
    );
  const pass = await kit.pass({ orgId, mode: 'test', holderEmail: a.owner.primary_email });
  const expectedUserId = a.owner.id;
  const post = (path: string, body: unknown, headers: Record<string, string> = a.headers) =>
    a.app.request(
      `${a.url}/passes/${path}`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', origin: 'https://wallet.test' },
        body: JSON.stringify(body),
      },
      ctx.env,
    );
  const path = pass.id;
  const enrollment = { expectedUserId, optIn: true };
  expect((await post(`${path}/test-enrollment`, enrollment)).status).toBe(200);
  const body = {
    expectedUserId,
    ownerGeneration: pass.ownerGeneration,
    mode: 'test',
    beneficiarySlot: 'self',
  };
  if (required) {
    const terms = JSON.stringify(sharingPolicyFixture);
    await run(
      db,
      `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
      VALUES (?,'test','p',1,?,?,?)`,
      [orgId, terms, expectedUserId, ctx.clock.now()],
    );
    await run(
      db,
      `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
      family_id,action,required,ask_at,terms_json,created_at)
      VALUES (?,?,'test',?,?,'p',1,'f','check_in',1,'when_added',?,?)`,
      [ctx.ids.id(), orgId, pass.id, pass.releaseId, terms, ctx.clock.now()],
    );
  }
  const linked = await (await post(`${path}/beneficiaries`, body)).json<{
    relationshipId: string;
  }>();
  const issue = async (hint: string) => {
    const tagId = ctx.ids.id();
    await run(
      db,
      `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at) VALUES (?,?,'test',?,'uid',?,?)`,
      [tagId, orgId, hint.repeat(16), hint, ctx.clock.now()],
    );
    const { carrierId } = await commission(ctx, authority, {
      tagId,
      lotId: ctx.ids.id(),
      condition: 'verified_stock',
    });
    return handoff(ctx, authority, {
      carrierId,
      expectedGeneration: 0,
      passId: path,
      relationshipId: linked.relationshipId,
    });
  };
  const assign = async (hint: string) =>
    claim(ctx, a.principal, path, { expectedUserId, ...(await issue(hint)) });
  const list = () => cards(ctx, a.principal, path);
  const firstCard = await assign('4821');
  const selected = { ...firstCard, expectedUserId, preferenceRevision: 0 };
  return { kit, ctx, db, a, guest, pass, post, path, body, issue, assign, list, selected };
}

describe('verified Test card controls', () => {
  it('orders one preferred assignment and closes it atomically on replacement without promoting the new card', async () => {
    const f = await fixture();
    await f.assign('6672');
    await run(
      f.db,
      `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
      VALUES (?,'test','p',1,?,?,?)`,
      [f.pass.orgId, JSON.stringify(sharingPolicyFixture), f.a.owner.id, f.ctx.clock.now()],
    );
    await run(
      f.db,
      `INSERT INTO profile_checks(id,org_id,mode,subject_id,family_id,recipient_id,action,
      suppressed,required_lock,revision,updated_at)
      SELECT ?,org_id,mode,subject_id,'f','r','check_in',1,1,4,? FROM credential_bindings WHERE id=?`,
      [f.ctx.ids.id(), f.ctx.clock.now(), f.selected.bindingId],
    );
    const primary = { ...f.selected, operation: 'primary' as const };
    const set = await f.post(`${f.path}/cards`, primary);
    expect(set.status, JSON.stringify(await set.clone().json())).toBe(200);
    const list = await f.list();
    expect(list.cards.map((c) => [c.hint, c.preferred])).toEqual([
      ['4821', true],
      ['6672', false],
    ]);
    await expect(controlCard(f.ctx, f.a.principal, f.path, primary)).rejects.toMatchObject({
      status: 409,
    });
    const replacement = await f.issue('9054');
    const replace = {
      ...f.selected,
      operation: 'replace' as const,
      preferenceRevision: 1,
      handoff: replacement.handoff,
    };
    await expect(
      controlCard(f.ctx, f.a.principal, f.path, { ...replace, handoff: 'a'.repeat(43) }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await f.list()).cards[0]?.hint).toBe('4821');
    f.kit.clock.advance(1);
    await controlCard(f.ctx, f.a.principal, f.path, replace);
    expect((await f.list()).cards.map((c) => [c.hint, c.preferred])).toEqual([
      ['9054', false],
      ['6672', false],
    ]);
    expect(
      await first(
        f.db,
        'SELECT suppressed,required_lock,revision FROM profile_checks WHERE org_id=?',
        [f.pass.orgId],
      ),
    ).toEqual({ suppressed: 1, required_lock: 1, revision: 4 });
    expect(
      await first(f.db, 'SELECT state FROM credential_bindings WHERE id=?', [f.selected.bindingId]),
    ).toEqual({ state: 'ended' });
    expect(
      await first(
        f.db,
        'SELECT assignment_id,revision FROM person_card_preferences WHERE profile_id=(SELECT test_person_id FROM carrier_assignments WHERE id=?)',
        [f.selected.assignmentId],
      ),
    ).toEqual({ assignment_id: null, revision: 2 });
    await expect(controlCard(f.ctx, f.a.principal, f.path, replace)).rejects.toMatchObject({
      status: 409,
    });
  });
  it('preserves a refusal across reissue and blocks that assignment after account erasure', async () => {
    const f = await fixture(true);
    const { ctx, db, path, selected, a } = f;
    const request = await first<{ id: string }>(
      db,
      'SELECT id FROM profile_requests WHERE pass_id=?',
      [path],
    );
    if (!request) throw new Error('Missing required request.');
    const notice = await profileDecisionNotice(ctx, a.principal, request.id);
    await decideProfileRequest(
      ctx,
      a.principal,
      request.id,
      {
        operation: 'decline',
        expectedRevision: notice.revision,
        noticeDigest: notice.noticeDigest,
      },
      ctx.ids.id(),
    );
    const readLock = () =>
      first(db, 'SELECT suppressed,required_lock,revision FROM profile_checks WHERE org_id=?', [
        f.pass.orgId,
      ]);
    const refusal = await readLock();
    expect(refusal).toMatchObject({ suppressed: 1, required_lock: 1 });
    const replacement = await f.issue('9054');
    f.kit.clock.advance(1);
    await controlCard(ctx, a.principal, path, {
      ...selected,
      operation: 'replace',
      handoff: replacement.handoff,
    });
    expect((await f.list()).cards.map((c) => c.hint)).toEqual(['9054']);
    expect(await readLock()).toEqual(refusal);
    const { etag } = await profilePrivacy(ctx, a.principal);
    await updateProfilePrivacy(
      ctx,
      a.principal,
      { expectedUserId: a.owner.id, status: 'erased' },
      etag,
    );
    await expect(profileDecisionNotice(ctx, a.principal, request.id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await f.list()).cards).toEqual([]);
    expect(await readLock()).toMatchObject({ suppressed: 1, required_lock: 1 });
    expect(
      await first(db, 'SELECT id FROM profile_decisions WHERE request_id=?', [request.id]),
    ).toBeNull();
  });

  it.each(['lost', 'return', 'unbind'] as const)(
    'isolates %s and refuses a different user or stale generation',
    async (operation) => {
      const f = await fixture();
      const body = { ...f.selected, operation };
      await expect(controlCard(f.ctx, f.guest.principal, f.path, body)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        controlCard(f.ctx, f.a.principal, f.path, { ...body, generation: 2 }),
      ).rejects.toMatchObject({ status: 403 });
      const before = await f.list();
      await controlCard(f.ctx, f.a.principal, f.path, body);
      expect((await f.list()).cards).toEqual([]);
      expect(
        await first(f.db, 'SELECT lost_at IS NOT NULL AS lost FROM nfc_tags WHERE id=?', [
          before.cards[0]?.tagId,
        ]),
      ).toEqual({ lost: Number(operation === 'lost') });
      expect(
        await first(f.db, 'SELECT state FROM credential_bindings WHERE id=?', [
          f.selected.bindingId,
        ]),
      ).toEqual({ state: 'ended' });
    },
  );
  it('checks a guest invitation without revealing another person or granting account ownership', async () => {
    const f = await fixture();
    const invite = await (
      await f.post(`${f.path}/invitations`, { ...f.body, beneficiarySlot: 'seat-2' })
    ).json<{ invitation: string }>();
    const input = { expectedUserId: f.guest.owner.id, invitation: invite.invitation };
    const preview = await f.post('seat-preview', input, f.guest.headers);
    expect(preview.headers.get('cache-control')).toContain('no-store');
    expect(await preview.json()).toEqual({
      passId: f.path,
      ownerGeneration: f.pass.ownerGeneration,
      mode: 'test',
      beneficiarySlot: 'seat-2',
    });
    expect(
      (await f.post(`${f.path}/test-enrollment`, { ...input, optIn: true }, f.guest.headers))
        .status,
    ).toBe(200);
    expect(
      (
        await f.post(
          `${f.path}/beneficiaries`,
          { ...f.body, ...input, beneficiarySlot: 'seat-2' },
          f.guest.headers,
        )
      ).status,
    ).toBe(200);
    expect((await f.post('seat-preview', input, f.guest.headers)).status).toBe(404);
    expect((await cards(f.ctx, f.guest.principal, f.path)).cards).toEqual([]);
    const list = await f.a.app.request(
      `${f.a.url}/passes/beneficiary-cards`,
      { headers: f.guest.headers },
      f.ctx.env,
    );
    expect(await list.json()).toEqual([
      { passId: f.path, name: expect.any(String), organization: expect.any(String) },
    ]);
    const ownerList = await f.a.app.request(
      `${f.a.url}/passes/beneficiary-cards`,
      { headers: f.a.headers },
      f.ctx.env,
    );
    expect(await ownerList.json()).toEqual([]);
    expect(await first(f.db, 'SELECT owner_user_id FROM passes WHERE id=?', [f.path])).toEqual({
      owner_user_id: f.a.owner.id,
    });
  });
});
