import { describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { reviewed } from '../scan/profile-checks-fixture.ts';
import { loseSharedStock } from './shared-sun.ts';
import { verifyRpc } from './verifier-service.ts';
import { sharedFixture } from './verify-presentation-test-fixtures.ts';

describe('private shared SUN verifier', () => {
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
  it('consumes a shared verdict with the winning protected admission and never reuses the reader envelope', async () => {
    const f = await sharedFixture();
    await f.register();
    const { a } = await f.assign();
    const { tenant: t } = a;
    const { kit, scanner } = t;
    const reserve = () => kit.post(scanner.headers, '/presentations/shared', a.input);
    expect((await reserve()).status).toBe(409);
    kit.env.CARRIER_VERIFIER = { reserve: (input) => verifyRpc(t.ctx, a.verifier, input) };
    const result = await reserve();
    expect(result.status).toBe(200);
    const receipt = await result.json<{ presentation: string }>();
    expect(
      await (
        await kit.post(scanner.headers, '/presentations/status', {
          idempotencyKey: t.body.idempotencyKey,
        })
      ).json(),
    ).toEqual(receipt);
    delete kit.env.CARRIER_VERIFIER;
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
    const won = await admitted.json<{ scanId: string }>();
    expect(await (await redeem()).json()).toMatchObject({ scanId: won.scanId, replay: true });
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
