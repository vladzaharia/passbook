import { describe, expect, it } from 'vitest';
import {
  type PresentationReceipt,
  PresentationReceiptSchema,
} from '../../../shared/contracts/scan-credentials.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { SharedPresentationSchema } from '../../../shared/contracts/shared-sun-presentation.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { reviewed } from '../scan/profile-checks-fixture.ts';
import { key } from '../scan/test-kit.ts';
import { prove, storedClaim } from './repo-shared-claim.ts';
import { loseSharedStock } from './shared-sun.ts';
import { verifyRpc } from './verifier-service.ts';
import { sharedFixture } from './verify-presentation-test-fixtures.ts';

describe('private shared SUN verifier', () => {
  it('binds one private phone handover, recovers the exact receipt and allows independent enrollment', async () => {
    const f = await sharedFixture();
    await f.register();
    const pair = await f.paired();
    await expect(pair.finish({ ...pair.input, expectedUserId: 'different' })).rejects.toMatchObject(
      { status: 403 },
    );
    const taken = await pair.finish();
    expect(await pair.finish()).toEqual(taken);
    const { a } = await pair.activate();
    expect((await a.verify()).state).toBe('reserved');
    expect(await first(f.db, 'SELECT ctr FROM nfc_tag_sun WHERE tag_id=?', [f.tagId])).toEqual({
      ctr: 3,
    });
    await loseSharedStock(f.ctx, f.admin, f.mediaId);
    await expect(pair.finish()).rejects.toThrow();
  });
  it('recovers an interrupted proof once and fences a suspended credential at redemption', async () => {
    const f = await sharedFixture();
    await f.register();
    const pair = await f.paired();
    const row = await first<{ pass_id: string }>(
      f.db,
      'SELECT pass_id FROM shared_sun_claims WHERE media_id=?',
      [f.mediaId],
    );
    if (!row) throw new Error('Missing Test handover');
    const staged = await storedClaim(
      f.db,
      await sha256Hex(pair.input.handoff),
      pair.holder.userId,
      pair.holder.sessionId,
      row.pass_id,
    );
    if (!staged) throw new Error('Missing Test claim');
    await prove(
      f.ctx,
      f.admin,
      pair.holder,
      staged,
      2,
      await sha256Hex(JSON.stringify(SharedPresentationSchema.parse(pair.input.sharedProof))),
    );
    await expect(f.assign()).rejects.toThrow();
    const { a, b } = await pair.activate();
    const receipt = await a.verify();
    await run(f.db, 'UPDATE shared_sun_handles SET ended_at=? WHERE id=?', [
      f.ctx.clock.now(),
      (await pair.finish()).bindingId,
    ]);
    await expect(pair.finish()).rejects.toThrow();
    expect(
      (
        await a.tenant.preflight(a.tenant.scanner.headers, {
          ...a.tenant.body,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
    expect(
      await first(f.db, 'SELECT pass_id FROM shared_sun_active_handles WHERE pass_id=?', [
        b.tenant.pass.id,
      ]),
    ).toEqual({ pass_id: b.tenant.pass.id });
  });
  it('refuses a changed handover and leaves expired proof reserved from other holders', async () => {
    const f = await sharedFixture();
    await f.register();
    const pair = await f.paired();
    const proof = structuredClone(pair.input);
    proof.sharedProof.intent.actionId = 'check_in';
    await expect(pair.finish(proof)).rejects.toMatchObject({ status: 403 });
    expect(await first(f.db, 'SELECT ctr FROM nfc_tag_sun WHERE tag_id=?', [f.tagId])).toEqual({
      ctr: 1,
    });
    f.clock.advance(300000);
    await expect(pair.finish()).rejects.toMatchObject({ status: 403 });
    await expect(f.assign()).rejects.toThrow();
  });
  it('requires an active commissioned target and rejects duplicate or stale registration', async () => {
    const f = await sharedFixture();
    await expect(
      f.register({ tagId: f.tagId, keysetId: 'foreign', keyVersion: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    await f.register();
    await expect(f.register()).rejects.toMatchObject({ status: 409 });
    const { a } = await f.assign();
    const receipt = await a.verify();
    await loseSharedStock(f.ctx, f.admin, f.mediaId);
    await expect(a.verify()).rejects.toMatchObject({ status: 409 });
    expect(
      (
        await a.tenant.preflight(a.tenant.scanner.headers, {
          ...a.tenant.body,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
  });
  it('returns only a desk referral for a shared proof after a staffed code decline', async () => {
    const f = await sharedFixture();
    await f.register();
    const { a } = await f.assign();
    const { kit, scanner, body, preflight, request } = a.tenant;
    const initial = ProfilePreflightResultSchema.parse(
      await (await preflight(scanner.headers, { ...body, idempotencyKey: key() })).json(),
    );
    if (initial.step !== 'review') throw new Error('Missing staffed review');
    const { attemptId, termsDigest } = initial.request;
    const stop = await kit.post(scanner.headers, `/profile-checks/${attemptId}/customer`, {
      operation: 'decline',
      termsDigest,
    });
    expect(await stop.json()).toEqual({ step: 'stopped' });

    const proof = await a.verify();
    const response = await preflight(scanner.headers, {
      ...body,
      input: { presentation: proof.presentation },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ step: 'desk' });
    expect(
      await first(f.db, 'SELECT id, state FROM profile_review_attempts WHERE request_id=?', [
        request.id,
      ]),
    ).toEqual({ id: attemptId, state: 'closed' });
    expect(
      await first(f.db, 'SELECT state FROM shared_sun_verdicts WHERE pass_id=?', [
        a.tenant.pass.id,
      ]),
    ).toEqual({ state: 'reserved' });
  });

  it('consumes a shared verdict with the winning protected admission and never reuses the reader envelope', async () => {
    const f = await sharedFixture();
    await f.register();
    const { a, b } = await f.assign();
    for (const candidate of [a, b]) {
      const { kit, scanner } = candidate.tenant;
      expect(
        (await kit.post(scanner.headers, '/presentations/shared', candidate.input)).status,
      ).toBe(409);
    }
    const reserve = async (candidate: typeof a) => {
      const { kit, scanner, ctx } = candidate.tenant;
      kit.env.CARRIER_VERIFIER = { reserve: (input) => verifyRpc(ctx, candidate.verifier, input) };
      const response = await kit.post(scanner.headers, '/presentations/shared', candidate.input);
      // The scanner loses the response body and retains only the operation key.
      return response.status;
    };
    const [firstStatus, secondStatus] = await Promise.all([reserve(a), reserve(b)]);
    const winner = firstStatus === 200 ? a : b;
    const other = winner === a ? b : a;
    const { tenant: t } = winner;
    const { kit, scanner } = t;
    const operation = { idempotencyKey: t.body.idempotencyKey };
    const recover = () => kit.post(scanner.headers, '/presentations/status', operation);
    let receipt: PresentationReceipt;
    try {
      expect([firstStatus, secondStatus]).toEqual(winner === a ? [200, 409] : [409, 200]);
      const rejected = await other.tenant.kit.post(
        other.tenant.scanner.headers,
        '/presentations/status',
        operation,
      );
      expect(rejected.status).toBe(403);
      const recovered = await recover();
      expect(recovered.status).toBe(200);
      receipt = PresentationReceiptSchema.parse(await recovered.json());
      expect(receipt).toMatchObject({
        state: 'reserved',
        expiresAt: winner.input.intent.expiresAt,
      });
      expect(
        await first(f.db, 'SELECT reference_digest FROM shared_sun_verdicts WHERE pass_id=?', [
          t.pass.id,
        ]),
      ).toEqual({ reference_digest: await sha256Hex(receipt.presentation) });
      const changed = await kit.post(scanner.headers, '/presentations/shared', {
        ...winner.input,
        intent: { ...winner.input.intent, actionId: 'different' },
      });
      expect(changed.status).toBe(409);
      expect(
        await first(f.db, 'SELECT pass_id FROM shared_sun_active_handles WHERE pass_id=?', [
          other.tenant.pass.id,
        ]),
      ).toEqual({ pass_id: other.tenant.pass.id });
      expect(await (await recover()).json()).toEqual(receipt);
    } finally {
      delete a.tenant.kit.env.CARRIER_VERIFIER;
      delete b.tenant.kit.env.CARRIER_VERIFIER;
    }
    const body = {
      idempotencyKey: t.body.idempotencyKey,
      actionId: t.body.actionId,
      input: { presentation: receipt.presentation },
    };
    const check = await reviewed({ ...t, preflight: () => t.preflight(t.scanner.headers, body) });
    expect((await check.outcome()).status).toBe(200);
    const redeem = () =>
      t.kit.post(t.scanner.headers, '/presentations/redeem', {
        idempotencyKey: t.body.idempotencyKey,
        presentation: receipt.presentation,
        continuation: check.attemptId,
      });
    const admitted = await redeem();
    expect(admitted.status).toBe(200);
    const retry = await redeem();
    const won = await retry.json<{ scanId: string }>();
    expect(won).toMatchObject({ replay: true, kind: 'ok' });
    expect(await (await redeem()).json()).toMatchObject({ scanId: won.scanId, replay: true });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id IN (?,?)', [
        t.pass.id,
        other.tenant.pass.id,
      ]),
    ).toEqual({ n: 1 });
    expect(
      await first(f.db, 'SELECT state FROM shared_sun_verdicts WHERE pass_id=?', [t.pass.id]),
    ).toEqual({ state: 'used' });
    expect(await first(f.db, 'SELECT ctr FROM nfc_tag_sun WHERE tag_id=?', [f.tagId])).toEqual({
      ctr: 2,
    });
  });
  it('issues one verdict across two audiences and recovers a lost response without extending expiry', async () => {
    const f = await sharedFixture();
    await f.register();
    const { a, b } = await f.assign();
    await expect(
      a.verify({ ...a.input, intent: { ...a.input.intent, actionId: 'different' } }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      a.verify({ ...a.input, sealed: { ...a.input.sealed, ciphertext: 'a'.repeat(64) } }),
    ).rejects.toMatchObject({ status: 403 });
    const attempts = await Promise.allSettled([a.verify(), b.verify()]);
    const wins = attempts.filter((x) => x.status === 'fulfilled');
    expect(wins).toHaveLength(1);
    const winner = attempts[0]?.status === 'fulfilled' ? a : b;
    const receipt = await winner.verify();
    expect(receipt).toEqual(wins[0]?.value);
    expect(JSON.stringify(receipt)).not.toContain(f.uid);
    expect(JSON.stringify(receipt)).not.toContain(f.tagId);
    expect(await first(f.db, 'SELECT ctr FROM nfc_tag_sun WHERE tag_id=?', [f.tagId])).toEqual({
      ctr: 2,
    });
    expect(
      await first(
        f.db,
        'SELECT count(*) AS n FROM shared_sun_verdicts WHERE target_id IN (SELECT id FROM shared_sun_targets WHERE tag_id=?)',
        [f.tagId],
      ),
    ).toEqual({ n: 1 });
    winner.tenant.kit.clock.advance(90_000);
    expect(await winner.verify()).toEqual({ ...receipt, state: 'expired' });
  });
});
