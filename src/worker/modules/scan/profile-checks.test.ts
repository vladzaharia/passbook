import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { sharingPolicyFixture } from '../passes/profile-policies-test-fixture.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { prepareRelationshipRequests } from '../people/repo-requests.ts';
import { enrollTestProfile, linkBeneficiary } from '../people/service-relationships.ts';
import { key, setupScanKit } from './test-kit.ts';

async function fixture(required: boolean, staffed = false) {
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
    const scanner = await kit.scanner({
      templateIds: [tpl],
      mode: 'test',
      ...(staffed ? { settings: { staffSignIn: true } } : {}),
    });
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
    if (staffed) {
      const staff = await kit.staff('manager');
      const signIn = await kit.post(scanner.headers, '/staff', {
        staffId: staff.id,
        pin: staff.pin,
      });
      expect(signIn.status).toBe(200);
    }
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

async function reviewed() {
  const f = await fixture(true, true);
  const { ctx, kit, db, pass, scanner, body, preflight, decide } = f;
  const start = ProfilePreflightResultSchema.parse(await (await preflight()).json());
  if (start.step !== 'review') throw new Error('Review not opened');
  const attemptId = start.request.attemptId;
  await decide('accept');
  const receiptId = ctx.ids.id();
  const now = ctx.clock.now();
  // P5 issues this only after a private display; a Test fixture stands in for the missing viewer.
  await run(
    db,
    `INSERT INTO profile_viewer_receipts(id,org_id,mode,pass_id,attempt_id,request_id,decision_id,
      request_revision,check_revision,profile_revision,recovery_epoch,user_access_revision,scanner_id,
      session_id,staff_id,staff_auth_epoch,actor_digest,viewed_at,expires_at)
    SELECT ?,a.org_id,a.mode,a.pass_id,a.id,a.request_id,d.id,d.request_revision,d.check_revision,
      person.profile_revision,person.recovery_epoch,u.access_revision,a.scanner_id,a.session_id,s.staff_id,
      s.staff_auth_epoch,a.actor_digest,?,?
    FROM profile_review_attempts a JOIN profile_decisions d ON d.request_id=a.request_id
    JOIN scanners s ON s.id=a.scanner_id JOIN users u ON u.id=d.actor_user_id
    JOIN test_people person ON person.user_id=u.id AND person.org_id=a.org_id
    WHERE a.id=?`,
    [receiptId, now, now + 15_000, attemptId],
  );
  const outcomeBody = { idempotencyKey: key(), receiptId, outcome: 'matched' };
  const outcome = (input = outcomeBody) =>
    kit.post(scanner.headers, `/profile-checks/${attemptId}/outcome`, input);
  const act = (input = body) =>
    kit.post(scanner.headers, '/actions', {
      ...input,
      continuation: attemptId,
      clientTs: kit.clock.now(),
    });
  return { ...f, attemptId, receiptId, outcomeBody, outcome, act, pass };
}

describe('private check receipt', () => {
  it('consumes only a matched receipt with the original action and replays the same admission', async () => {
    const { db, pass, attemptId, body, preflight, outcome, outcomeBody, act } = await reviewed();
    expect((await act()).status).toBe(409);
    expect((await outcome({ ...outcomeBody, receiptId: 'wrong' })).status).toBe(409);
    expect(await (await outcome()).json()).toEqual({ step: 'recorded' });
    expect(await (await outcome()).json()).toEqual({ step: 'recorded' });
    expect((await outcome({ ...outcomeBody, outcome: 'mismatch' })).status).toBe(409);
    expect(await (await preflight()).json()).toEqual({ step: 'continue', continuation: attemptId });
    expect((await act({ ...body, idempotencyKey: key() })).status).toBe(409);
    expect((await act({ ...body, actionId: 'auto' })).status).toBe(409);
    const firstResult = await act();
    expect(firstResult.status).toBe(200);
    const won = await firstResult.json<{ scanId: string }>();
    expect(won).toMatchObject({ kind: 'ok' });
    expect(await (await act()).json()).toMatchObject({
      kind: 'ok',
      scanId: won.scanId,
      replay: true,
    });
    expect(
      await first(db, 'SELECT state FROM profile_review_attempts WHERE id=?', [attemptId]),
    ).toEqual({ state: 'used' });
    expect(
      await first(db, 'SELECT state FROM profile_requests WHERE pass_id=?', [pass.id]),
    ).toEqual({ state: 'used' });
    expect(await first(db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [pass.id])).toEqual({
      n: 1,
    });
  });

  it('rechecks the original one-time customer session at the winning act', async () => {
    const ready = await reviewed();
    expect((await ready.outcome()).status).toBe(200);
    await run(
      ready.db,
      `UPDATE sessions SET revoked_at=? WHERE id_hash IN
      (SELECT session_id_hash FROM profile_decisions WHERE request_id=?)`,
      [ready.ctx.clock.now(), ready.request.id],
    );
    expect((await ready.act()).status).toBe(409);
    expect(
      await first(ready.db, 'SELECT id FROM scans WHERE pass_id=?', [ready.pass.id]),
    ).toBeNull();
  });

  it('denies withdrawal after review and refuses an expired receipt', async () => {
    const ready = await reviewed();
    expect((await ready.outcome()).status).toBe(200);
    await ready.decide('withdraw');
    expect((await ready.act()).status).toBe(409);
    expect(
      await first(ready.db, 'SELECT id FROM scans WHERE pass_id=?', [ready.pass.id]),
    ).toBeNull();
    const expired = await reviewed();
    expired.kit.clock.advance(15_000);
    expect((await expired.outcome()).status).toBe(409);
    expect((await expired.act()).status).toBe(409);
  });
});
