import { expect, it } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { first } from '../../platform/db.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

async function start() {
  const f = await fixture(true, true);
  const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (step.step !== 'review') throw new Error('Missing review');
  const mintKey = key();
  const mint = (headers = f.scanner.headers, body = { idempotencyKey: mintKey }) =>
    f.kit.post(headers, `/profile-checks/${step.request.attemptId}/referral`, body);
  return { ...f, step, mintKey, mint };
}
it('exchanges a private one-use referral for a neutral manager call and returns the same call on retry', async () => {
  const f = await start();
  const firstMint = await f.mint();
  expect(firstMint.status, JSON.stringify(await firstMint.clone().json())).toBe(200);
  const prepared = (await firstMint.json()) as { dispatchRef: string; expiresAt: number };
  expect(prepared.dispatchRef).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(await (await f.mint()).json()).toEqual(prepared);
  expect((await f.mint(f.scanner.headers, { idempotencyKey: key() })).status).toBe(409);
  const stored = await first(f.db, 'SELECT * FROM profile_help_referrals WHERE attempt_id=?', [
    f.step.request.attemptId,
  ]);
  expect(JSON.stringify(stored)).not.toContain(prepared.dispatchRef);
  const other = await f.device(f.ctx.ids.id());
  expect((await f.mint(other.headers)).status).toBe(404);
  const exchangeKey = key();
  const body = { dispatchRef: prepared.dispatchRef, idempotencyKey: exchangeKey };
  expect((await f.kit.post(other.headers, '/profile-referrals/exchange', body)).status).toBe(404);
  const [left, right] = await Promise.all([
    f.kit.post(f.scanner.headers, '/profile-referrals/exchange', body),
    f.kit.post(f.scanner.headers, '/profile-referrals/exchange', body),
  ]);
  expect(left.status, JSON.stringify(await left.clone().json())).toBe(200);
  expect(right.status, JSON.stringify(await right.clone().json())).toBe(200);
  const a = (await left.json()) as {
    request: { id: string; needs: string; passId: string | null };
    reachable: boolean;
  };
  const b = (await right.json()) as { request: { id: string } };
  expect(a.request.id).toBe(b.request.id);
  expect(a.request.needs).toBe('manager');
  expect(a.request.passId).toBeNull();
  expect(a.reachable).toBe(false);
  const help = await first(
    f.db,
    'SELECT pass_id,template_id,scan_id,reason_code,action_id,request_hash FROM scan_help_requests WHERE id=?',
    [a.request.id],
  );
  expect(help).toEqual({
    pass_id: null,
    template_id: null,
    scan_id: null,
    reason_code: null,
    action_id: null,
    request_hash: null,
  });
  expect(
    (
      await f.kit.post(f.scanner.headers, '/profile-referrals/exchange', {
        ...body,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(409);
});
it('invalidates a canceled referral before any help call exists', async () => {
  const f = await start();
  const prepared = (await (await f.mint()).json()) as { dispatchRef: string };
  const body = { dispatchRef: prepared.dispatchRef };
  const [left, right] = await Promise.all([
    f.kit.post(f.scanner.headers, '/profile-referrals/cancel', body),
    f.kit.post(f.scanner.headers, '/profile-referrals/cancel', body),
  ]);
  expect(left.status).toBe(200);
  expect(right.status).toBe(200);
  expect(
    (
      await f.kit.post(f.scanner.headers, '/profile-referrals/exchange', {
        ...body,
        idempotencyKey: key(),
      })
    ).status,
  ).toBe(404);
  expect(
    await first(f.db, 'SELECT state, help_id FROM profile_help_referrals WHERE attempt_id=?', [
      f.step.request.attemptId,
    ]),
  ).toEqual({ state: 'cancelled', help_id: null });
});

it('cancels the dispatched call when its private referral is canceled', async () => {
  const f = await start();
  const prepared = (await (await f.mint()).json()) as { dispatchRef: string };
  const response = await f.kit.post(f.scanner.headers, '/profile-referrals/exchange', {
    dispatchRef: prepared.dispatchRef,
    idempotencyKey: key(),
  });
  expect(response.status).toBe(200);
  const call = (await response.json()) as { request: { id: string } };
  const canceled = await f.kit.post(f.scanner.headers, '/profile-referrals/cancel', {
    dispatchRef: prepared.dispatchRef,
  });
  expect(canceled.status).toBe(200);
  expect(
    await first(f.db, 'SELECT state FROM scan_help_requests WHERE id=?', [call.request.id]),
  ).toEqual({ state: 'cancelled' });
});
