import { beforeAll, expect, it } from 'vitest';
import { makeOrg, makeSession } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { resolveSession } from '../auth/sessions.ts';
import { claim, commission, handoff, issue } from '../carriers/service.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_GATE_WRITE, RACE_PREDICATE_AUTHORIZED, RACE_SCAN_CLAIM } from './race-tags.ts';
import { actTag, nextUid, resolveTag, tagsOn } from './tags-resolve-test-fixtures.ts';
import { key, startScanCredentialTransfer } from './test-kit.ts';

beforeAll(async () => {
  await setupActionFixture();
  await tagsOn();
});

async function stock(kind: 'loan' | 'bearer' | 'registered' = 'loan') {
  const { ctx, org, env } = kit;
  const session = await makeSession(kit.fx, { userId: 'admin-1', roles: ['admin'] });
  const auth = await resolveSession(env, kit.clock, session.cookieValue);
  if (!auth) throw new Error('Missing operator');
  const authority = await tenantAuthorityOf(
    ctx,
    { ...auth, mode: 'test' },
    org.id,
    'passes:operate',
  );
  const uid = nextUid();
  const tagId = ctx.ids.id();
  const { ref, hint } = await tagRef(env, org.id, 'test', uid);
  const now = ctx.clock.now();
  await run(
    env.DB,
    `INSERT INTO nfc_tags(id,org_id,mode,tag_ref,system,hint,created_at)
     VALUES(?,?,'test',?,'uid',?,?)`,
    [tagId, org.id, ref, hint, now],
  );
  const { carrierId } = await commission(ctx, authority, {
    tagId,
    lotId: ctx.ids.id(),
    condition: 'verified_stock',
  });
  const member = kind === 'registered' ? await profileOwner(ctx) : null;
  if (member)
    await run(
      env.DB,
      "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
      [member.owner.primary_email, member.owner.id, now],
    );
  const pass = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', ...(member && { holderEmail: member.owner.primary_email }) },
  );
  const expiresAt = now + 60_000;
  const target = { carrierId, passId: pass.id, expectedGeneration: 0 };
  const assign = async () => {
    if (kind !== 'registered') return issue(ctx, authority, { ...target, kind, expiresAt });
    if (!member) throw new Error('Missing beneficiary');
    const expectedUserId = member.owner.id;
    await enrollTestProfile(ctx, member.principal, pass.id, { expectedUserId, optIn: true });
    const { relationshipId } = await linkBeneficiary(
      ctx,
      member.principal,
      pass.id,
      {
        expectedUserId,
        mode: 'test',
        ownerGeneration: pass.ownerGeneration,
        beneficiarySlot: 'self',
      },
      prepareRelationshipRequests,
    );
    const invite = await handoff(ctx, authority, { ...target, relationshipId });
    return claim(ctx, member.principal, pass.id, { expectedUserId, handoff: invite.handoff });
  };
  const assigned = await assign();
  const scanner = await kit.scanner({
    mode: 'test',
    templateIds: [tpl],
    settings: { roleWithoutSignIn: 'desk', tags: { confirmBasic: 'none' } },
  });
  const close = (db: D1Database) =>
    run(db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [now, assigned.assignmentId]);
  const gate = () => first(env.DB, 'SELECT count FROM scan_gates WHERE pass_id=?', [pass.id]);
  return { uid, tagId, pass, headers: scanner.headers, expiresAt, close, gate };
}

it('resolves a registered beneficiary and stops on loss of the relationship', async () => {
  const { uid, pass, headers, gate } = await stock('registered');
  expect(await resolveTag(headers, uid)).toMatchObject({
    kind: 'ready',
    card: { passId: pass.id },
  });
  await run(kit.env.DB, 'UPDATE profile_relationships SET ended_at=? WHERE pass_id=?', [
    kit.clock.now(),
    pass.id,
  ]);
  expect(await actTag(headers, uid)).toMatchObject({ kind: 'refused', card: null });
  expect(await gate()).toBeNull();
});

it('uses the assigned pass once and replays only while the assignment is current', async () => {
  const { headers, uid, pass, tagId, gate, close } = await stock('bearer');
  const other = await kit.scanPass(tpl, {}, { mode: 'test' });
  expect(await resolveTag(headers, uid)).toMatchObject({
    kind: 'ready',
    card: { passId: pass.id },
    tag: { scope: 'pass', assurance: 'basic' },
  });
  expect(await actTag(headers, uid, {}, { passId: other.id })).toMatchObject({ kind: 'refused' });
  expect(await gate()).toBeNull();
  const request = { idempotencyKey: key() };
  const admission = await actTag(headers, uid, request, { passId: pass.id });
  expect(admission.kind).toBe('ok');
  expect(await actTag(headers, uid, request, { passId: pass.id })).toMatchObject({
    replay: true,
    scanId: admission.scanId,
  });
  expect(await gate()).toEqual({ count: 1 });
  expect(await first(kit.env.DB, 'SELECT 1 FROM tag_bindings WHERE tag_id=?', [tagId])).toBeNull();
  const { fired, result } = await beforeBatch(kit.env, RACE_PREDICATE_AUTHORIZED, close, () =>
    actTag(headers, uid, request, { passId: pass.id }),
  );
  expect(fired).toBe(true);
  expect(result).toMatchObject({ kind: 'refused', replay: false, card: null });
  expect(await actTag(headers, uid, request, { passId: pass.id })).toMatchObject({
    kind: 'refused',
    card: null,
    replay: false,
  });
  expect(await gate()).toEqual({ count: 1 });
});

it('stops a loan at expiry and rejects the same tap outside the tenant or Test scope', async () => {
  const { headers, uid, expiresAt, gate } = await stock();
  const other = await makeOrg(kit.fx);
  const foreign = await kit.scanner({
    orgId: other.id,
    mode: 'test',
    settings: { roleWithoutSignIn: 'desk' },
  });
  const live = await kit.scanner({ templateIds: [tpl], settings: { roleWithoutSignIn: 'desk' } });
  expect(await resolveTag(foreign.headers, uid)).toMatchObject({ kind: 'refused', card: null });
  expect(await resolveTag(live.headers, uid)).toMatchObject({ kind: 'refused', card: null });
  const now = kit.clock.now();
  try {
    kit.clock.set(expiresAt - 1);
    expect(await resolveTag(headers, uid)).toMatchObject({ kind: 'ready' });
    kit.clock.set(expiresAt);
    expect(await actTag(headers, uid)).toMatchObject({ kind: 'refused', card: null });
    expect(await gate()).toBeNull();
  } finally {
    kit.clock.set(now);
  }
});

it.each([RACE_SCAN_CLAIM, RACE_GATE_WRITE])('rechecks custody at %s', async (at) => {
  const { headers, uid, gate, close } = await stock();
  const { fired, result } = await beforeBatch(kit.env, at, close, () => actTag(headers, uid));
  expect(fired).toBe(true);
  expect(result.kind).not.toBe('ok');
  expect(await gate()).toBeNull();
});

it('stops lost stock and a pass whose credential generation moved', async () => {
  const lost = await stock();
  await run(kit.env.DB, "UPDATE nfc_tags SET lost_at=?, lost_by='admin-1' WHERE id=?", [
    kit.clock.now(),
    lost.tagId,
  ]);
  expect(await resolveTag(lost.headers, lost.uid)).toMatchObject({
    kind: 'refused',
    reason: 'tag_lost',
  });
  const stale = await stock();
  await startScanCredentialTransfer(kit, stale.pass.id);
  expect(await actTag(stale.headers, stale.uid)).toMatchObject({ kind: 'refused', card: null });
  expect(await stale.gate()).toBeNull();
});
