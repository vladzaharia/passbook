import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first, run } from '../../platform/db.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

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

  it('advances only the first eligible required review, without granting consent or recording admission', async () => {
    const f = await fixture(true, true, {}, undefined, { askAt: 'first_scan' });
    const state = () =>
      first(f.db, 'SELECT state,revision FROM profile_requests WHERE id=?', [f.request.id]);
    const untouched = { state: 'upcoming', revision: 1 };
    expect(await state()).toEqual(untouched);
    const denied = await f.preflight(f.scanner.headers, {
      ...f.body,
      input: { method: 'manual', passId: f.pass.id },
    });
    expect(await denied.json()).toEqual({ step: 'desk' });
    expect(await state()).toEqual(untouched);
    const step = await (await f.preflight()).json();
    expect(step).toMatchObject({ step: 'review', request: { askAt: 'first_scan' } });
    const pending = { state: 'pending', revision: 2 };
    expect(await state()).toEqual(pending);
    expect(await (await f.preflight()).json()).toEqual(step);
    const other = await f.device();
    expect(await (await f.preflight(other.headers)).json()).toMatchObject({ step: 'review' });
    expect(await state()).toEqual(pending);
    expect(
      await first(f.db, 'SELECT id FROM profile_decisions WHERE request_id=?', [f.request.id]),
    ).toBeNull();
    expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
    await f.decide('accept');
    expect(await (await f.preflight()).json()).toMatchObject({ step: 'wait' });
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
    expect(await action.json()).toMatchObject({ code: 'SCAN_PASS_CHANGED' });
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
it('routes an earlier account refusal to private in-person help without repeating the question', async () => {
  const f = await fixture(true, true);
  await f.decide('decline');
  const result = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (result.step !== 'desk' || !result.attemptId) throw new Error('Expected a private referral');
  expect(Object.keys(result).sort()).toEqual(['attemptId', 'step']);
  expect(await (await f.preflight()).json()).toEqual(result);
  const path = `/profile-checks/${result.attemptId}`;
  const posted = (action: string, body: object) =>
    f.kit.post(f.scanner.headers, path + action, body);
  const referral = await posted('/referral', { idempotencyKey: f.ctx.ids.id() });
  expect(referral.status).toBe(200);
  expect(await referral.json()).toMatchObject({ dispatchRef: expect.any(String) });
  expect(
    (await posted('/customer', { operation: 'handoff', termsDigest: 'A'.repeat(43) })).ok,
  ).toBe(false);
  expect(await (await posted('/view', { operation: 'open' })).json()).not.toMatchObject({
    step: 'display',
  });
  const action = await f.kit.post(f.scanner.headers, '/actions', {
    ...f.body,
    clientTs: f.kit.clock.now(),
    continuation: result.attemptId,
  });
  expect(action.ok).toBe(false);
  expect(
    await first(f.db, 'SELECT id FROM profile_access_events WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
});
