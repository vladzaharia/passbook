import { describe, expect, it } from 'vitest';
import { PresentationReceiptSchema } from '../../../shared/contracts/scan-credentials.ts';
import { first, run } from '../../platform/db.ts';
import { protectedTap } from './presentation-test-fixtures.ts';
import { reviewed } from './profile-checks-fixture.ts';
import { key } from './test-kit.ts';

describe('protected secure presentation', () => {
  it('moves the counter once, recovers a lost response and burns the reference on cancel', async () => {
    const f = await protectedTap();
    const receipts = await Promise.all([f.reserve(), f.reserve()]);
    const firstReceipt = PresentationReceiptSchema.parse(await receipts[0]?.json());
    expect(await receipts[1]?.json()).toEqual(firstReceipt);
    expect(await (await f.status()).json()).toEqual(firstReceipt);
    expect(await f.counter()).toEqual({ ctr: 2 });
    expect(
      (await f.post('', { intent: { ...f.intent, actionId: 'other' }, evidence: f.evidence }))
        .status,
    ).toBe(409);
    expect(
      (
        await f.post('', {
          intent: f.intent,
          evidence: { ...f.evidence, tag: { ...f.evidence.tag, uid: '04AABBCCDDEE02' } },
        })
      ).status,
    ).toBe(409);
    const cancel = await f.post('/cancel', { presentation: firstReceipt.presentation });
    expect(await cancel.json()).toMatchObject({ state: 'cancelled' });
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: firstReceipt.presentation },
        })
      ).status,
    ).toBe(409);
    const another = await f.device();
    expect(
      (await f.post('/status', { idempotencyKey: f.operation.idempotencyKey }, another.headers))
        .status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('does not accept the same tap in another operation or a changed assignment', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    const another = await (
      await f.post('/intent', { ...f.operation, idempotencyKey: key() })
    ).json();
    expect((await f.post('', { intent: another, evidence: f.evidence })).status).toBe(409);
    await run(f.db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
      f.ctx.clock.now(),
      f.assignment,
    ]);
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('expires a reservation without a new counter or extended receipt', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    f.kit.clock.advance(90_000);
    expect(await (await f.status()).json()).toEqual({ ...receipt, state: 'expired' });
    expect(await (await f.reserve()).json()).toEqual({ ...receipt, state: 'expired' });
    expect(
      (
        await f.preflight(f.scanner.headers, {
          ...f.operation,
          input: { presentation: receipt.presentation },
        })
      ).status,
    ).toBe(409);
    expect(await f.counter()).toEqual({ ctr: 2 });
  });

  it('admits the matched review once, without resubmitting the original URL', async () => {
    const f = await protectedTap();
    const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
    const body = { ...f.operation, input: { presentation: receipt.presentation } };
    const check = await reviewed({ ...f, preflight: () => f.preflight(f.scanner.headers, body) });
    expect((await check.outcome()).status).toBe(200);
    const redeem = () =>
      f.post('/redeem', {
        idempotencyKey: f.operation.idempotencyKey,
        presentation: receipt.presentation,
        continuation: check.attemptId,
      });
    const act = await redeem();
    expect(act.status).toBe(200);
    const result = await act.json<{ scanId: string }>();
    expect(result).toMatchObject({ kind: 'ok', replay: false });
    expect(await (await redeem()).json()).toMatchObject({
      kind: 'ok',
      scanId: result.scanId,
      replay: true,
    });
    expect(await (await f.status()).json()).toMatchObject({ state: 'used' });
    expect(await f.counter()).toEqual({ ctr: 2 });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM scans WHERE pass_id=?', [f.pass.id]),
    ).toEqual({ n: 1 });
  });
});
