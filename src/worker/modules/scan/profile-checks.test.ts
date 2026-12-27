import { describe, expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { fixture } from './profile-checks-test-fixture.ts';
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
  const { kit, pass, scanner, body, preflight, decide } = f;
  const start = ProfilePreflightResultSchema.parse(await (await preflight()).json());
  if (start.step !== 'review') throw new Error('Review not opened');
  const attemptId = start.request.attemptId;
  await decide('accept');
  const result = await kit.post(scanner.headers, `/profile-checks/${attemptId}/view`, {
    operation: 'open',
  });
  expect(result.status).toBe(200);
  const display = StaffProfileViewSchema.parse(await result.json());
  if (display.step !== 'display') throw new Error('Private display refused');
  const receiptId = display.receiptId;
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
