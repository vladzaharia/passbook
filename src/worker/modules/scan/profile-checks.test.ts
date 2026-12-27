import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { key, setupScanKit } from './test-kit.ts';

async function fixture(required: boolean) {
  const kit = await setupScanKit();
  const { ctx } = kit;
  const db = ctx.env.DB;
  const tpl = await kit.scanTemplate('Test day pass', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
  const owner = await profileOwner(ctx);
  await run(
    db,
    "INSERT INTO user_emails(email,user_id,verified_via,verified_at) VALUES (?,?,'oidc',?)",
    [owner.owner.primary_email, owner.owner.id, ctx.clock.now()],
  );
  const pass = await kit.scanPass(
    tpl,
    {},
    { mode: 'test', holderEmail: owner.owner.primary_email },
  );
  const policy = {
    ...sharingPolicyFixture,
    policyId: ctx.ids.id(),
    familyId: ctx.ids.id(),
    recipientId: ctx.ids.id(),
  };
  const terms = JSON.stringify(policy);
  await run(
    db,
    `INSERT INTO profile_sharing_policies(org_id,mode,policy_id,version,terms_json,approved_by,approved_at)
    VALUES (?,'test',?,1,?,?,?)`,
    [pass.orgId, policy.policyId, terms, owner.owner.id, ctx.clock.now()],
  );
  await run(
    db,
    `INSERT INTO pass_profile_policies(id,org_id,mode,pass_id,release_id,policy_id,policy_version,
    family_id,action,required,ask_at,terms_json,created_at) VALUES (?,?,'test',?,?,?,1,?,'check_in',?,'when_added',?,?)`,
    [
      ctx.ids.id(),
      pass.orgId,
      pass.id,
      pass.releaseId,
      policy.policyId,
      policy.familyId,
      required,
      terms,
      ctx.clock.now(),
    ],
  );
  await enrollTestProfile(ctx, owner.principal, pass.id, {
    expectedUserId: owner.owner.id,
    optIn: true,
  });
  const linked = await linkBeneficiary(
    ctx,
    owner.principal,
    pass.id,
    {
      mode: 'test',
      ownerGeneration: pass.ownerGeneration,
      expectedUserId: owner.owner.id,
      beneficiarySlot: 'self',
    },
    prepareRelationshipRequests,
  );
  const request = await first<{ id: string }>(
    db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [pass.id],
  );
  if (!request) throw new Error('Missing request');
  const sessionId = ctx.ids.id();
  const device = async () => {
    const scanner = await kit.scanner({ templateIds: [tpl], mode: 'test' });
    if (!(await first(db, 'SELECT id FROM scanning_sessions WHERE id=?', [sessionId])))
      await run(
        db,
        `INSERT INTO scanning_sessions(id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
        SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
        [sessionId, JSON.stringify({ templateIds: [tpl] }), scanner.id],
      );
    await run(
      db,
      `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
      SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [sessionId, scanner.id],
    );
    return scanner;
  };
  const scanner = await device();
  const input = { code: await kit.codeOf(pass.id), method: 'camera' };
  const body = { idempotencyKey: key(), input, actionId: 'check_in' };
  const preflight = (headers = scanner.headers, request = body) =>
    kit.post(headers, '/profile-checks', request);
  const decide = async (operation: 'accept' | 'decline' | 'withdraw') => {
    const notice = await profileDecisionNotice(ctx, owner.principal, request.id);
    await decideProfileRequest(
      ctx,
      owner.principal,
      request.id,
      { operation, expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
      key(),
    );
  };
  return { ctx, kit, db, pass, linked, request, device, scanner, body, preflight, decide };
}

describe('private scan review', () => {
  it('keeps optional checks and ordinary scans on the existing path', async () => {
    const { kit, db, scanner, body, pass, preflight } = await fixture(false);
    const resolved = await kit.post(scanner.headers, '/resolve', {
      input: body.input,
      idempotencyKey: key(),
      clientTs: kit.clock.now(),
    });
    expect(await resolved.json()).toMatchObject({ kind: 'ready' });
    const res = await preflight();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ step: 'none' });
    expect(
      await first(db, 'SELECT id FROM profile_review_attempts WHERE pass_id=?', [pass.id]),
    ).toBeNull();
    const act = await kit.post(scanner.headers, '/actions', { ...body, clientTs: kit.clock.now() });
    expect(act.status).toBe(200);
    expect(await act.json()).toMatchObject({ kind: 'ok' });
  });

  it('shares the request without sharing the attempt or disclosing private details', async () => {
    const { db, pass, linked, request, device, scanner, body, preflight, decide } =
      await fixture(true);
    const firstResponse = await preflight();
    expect(firstResponse.status).toBe(200);
    expect(firstResponse.headers.get('cache-control')).toContain('no-store');
    const review = ProfilePreflightResultSchema.parse(await firstResponse.json());
    expect(review).toMatchObject({
      step: 'review',
      request: { recipient: 'Arc', outputs: ['full_name'] },
    });
    expect(JSON.stringify(review)).not.toContain(request.id);
    expect(JSON.stringify(review)).not.toContain(linked.relationshipId);
    expect(JSON.stringify(review)).not.toContain(pass.id);
    expect(await (await preflight()).json()).toEqual(review);
    const other = await device();
    const second = await (await preflight(other.headers)).json();
    expect(second).not.toEqual(review);
    expect(
      await first(db, 'SELECT count(*) AS n FROM profile_review_attempts WHERE request_id=?', [
        request.id,
      ]),
    ).toEqual({ n: 2 });
    expect((await preflight(scanner.headers, { ...body, actionId: 'auto' })).status).toBe(409);
    await decide('accept');
    expect(await (await preflight()).json()).toMatchObject({ step: 'wait' });
    await decide('withdraw');
    expect(await (await preflight()).json()).toEqual({ step: 'desk' });
    expect(
      await first(db, 'SELECT id FROM profile_access_events WHERE pass_id=?', [pass.id]),
    ).toBeNull();
  });

  it('blocks an ordinary action before a claim, gate or occupancy write and expires the attempt', async () => {
    const { kit, db, scanner, body, pass, preflight } = await fixture(true);
    const action = await kit.post(scanner.headers, '/actions', {
      ...body,
      clientTs: kit.clock.now(),
    });
    expect(action.status).toBe(409);
    expect(
      await first(db, 'SELECT id FROM scans WHERE actor_key=?', [`s:${scanner.id}`]),
    ).toBeNull();
    expect(await first(db, 'SELECT pass_id FROM scan_gates WHERE pass_id=?', [pass.id])).toBeNull();
    expect(
      await first(db, 'SELECT pass_id FROM scan_presence WHERE pass_id=?', [pass.id]),
    ).toBeNull();
    expect((await preflight()).status).toBe(200);
    kit.clock.advance(90_000);
    expect((await preflight()).status).toBe(409);
    expect(
      await (
        await preflight(scanner.headers, { ...body, input: { ...body.input, method: 'nfc' } })
      ).json(),
    ).toEqual({ step: 'retap' });
  });
});
