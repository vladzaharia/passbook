import { describe, expect, it, vi } from 'vitest';
import { PresentationReceiptSchema } from '../../../shared/contracts/scan-credentials.ts';
import { first, run } from '../../platform/db.ts';
import { assetActorFor } from '../scan/asset-test-fixtures.ts';
import { protectedTap } from '../scan/presentation-test-fixtures.ts';
import { reviewed } from '../scan/profile-checks-fixture.ts';
import { deliverPassage, provisionLane, recordPassage } from './passage-controller.ts';
import { commandOf } from './repo-passage.ts';

async function fixture() {
  const f = await protectedTap();
  const { kit, ctx, db, operation, scanner } = f;
  const actor = await assetActorFor(kit, scanner);
  const lane = await provisionLane(ctx, actor);
  const receipt = PresentationReceiptSchema.parse(await (await f.reserve()).json());
  const body = { ...operation, input: { presentation: receipt.presentation } };
  const check = await reviewed({ ...f, preflight: () => f.preflight(scanner.headers, body) });
  expect((await check.outcome()).status).toBe(200);
  const redeem = () =>
    f.post('/redeem', {
      idempotencyKey: operation.idempotencyKey,
      presentation: receipt.presentation,
      continuation: check.attemptId,
    });
  expect((await redeem()).status).toBe(200);
  expect((await redeem()).status).toBe(200);
  const command = await commandOf(ctx, actor, operation.idempotencyKey);
  if (!command) throw new Error('No command');
  const pulse = vi.fn();
  const current = vi.fn(() => true);
  const device = {
    laneId: lane.id,
    generation: lane.generation,
    encounterId: command.encounterId,
    pulse,
    current,
  };
  const deliver = (reader = device) => deliverPassage(ctx, actor, operation.idempotencyKey, reader);
  const identify = (kind: 'crossed' | 'recovery', reference = 'attended-1') =>
    recordPassage(ctx, actor, operation.idempotencyKey, {
      encounterId: device.encounterId,
      kind,
      reference,
    });
  return { f, ctx, db, actor, lane, operation, device, command, pulse, current, deliver, identify };
}

describe('bounded passage commands', () => {
  it('preserves one pulse decision through loss and reboot and records attended recovery independently', async () => {
    const f = await fixture();
    expect(
      await first(f.db, 'SELECT count(*) n FROM passage_commands WHERE lane_id=?', [f.lane.id]),
    ).toEqual({ n: 1 });
    f.pulse.mockRejectedValueOnce(new Error('ack lost'));
    await expect(f.deliver()).rejects.toThrow('ack lost');
    const recovered = vi.fn();
    expect(await f.deliver({ ...f.device, pulse: recovered })).toEqual({
      state: 'sent',
      replay: true,
    });
    expect(f.pulse).toHaveBeenCalledOnce();
    expect(recovered).not.toHaveBeenCalled();
    expect(await f.identify('recovery')).toEqual({ state: 'attended', replay: false });
    expect(await f.identify('recovery')).toEqual({ state: 'attended', replay: true });
    await expect(f.identify('recovery', 'different')).rejects.toMatchObject({
      code: 'PASSAGE_CHANGED',
    });
    await expect(f.identify('crossed')).rejects.toMatchObject({ code: 'PASSAGE_CHANGED' });
  });
  it('rejects expiry, removal and a different lane or encounter without a pulse', async () => {
    const f = await fixture();
    await expect(f.deliver({ ...f.device, generation: 2 })).rejects.toMatchObject({
      code: 'PASSAGE_CHANGED',
    });
    await expect(f.deliver({ ...f.device, encounterId: 'next' })).rejects.toMatchObject({
      code: 'PASSAGE_CHANGED',
    });
    f.current.mockReturnValueOnce(false);
    await expect(f.deliver()).rejects.toMatchObject({ code: 'PASSAGE_CHANGED' });
    f.f.kit.clock.advance(1000);
    await expect(f.deliver()).rejects.toMatchObject({ code: 'PASSAGE_CHANGED' });
    expect(f.pulse).not.toHaveBeenCalled();
  });
  it('does not open when removal happens after journal commit', async () => {
    const f = await fixture();
    f.current.mockReturnValueOnce(true).mockReturnValueOnce(false);
    await expect(f.deliver()).rejects.toMatchObject({ code: 'PASSAGE_CHANGED' });
    expect(await f.deliver()).toMatchObject({ replay: true });
    expect(f.pulse).not.toHaveBeenCalled();
    expect(await f.identify('recovery')).toMatchObject({ state: 'attended' });
  });
  it('fences a revoked credential after admission and before the command claim', async () => {
    const f = await fixture();
    await run(f.db, 'UPDATE carrier_assignments SET closed_at=? WHERE id=?', [
      f.ctx.clock.now(),
      f.f.assignment,
    ]);
    await expect(f.deliver()).rejects.toMatchObject({ code: 'SCAN_PASS_CHANGED' });
    expect(f.pulse).not.toHaveBeenCalled();
    expect(
      await first(f.db, 'SELECT count(*) n FROM passage_receipts WHERE command_id=?', [
        f.command.id,
      ]),
    ).toEqual({ n: 0 });
  });
  it('binds observed passage to one committed instruction', async () => {
    const f = await fixture();
    await expect(f.identify('crossed')).rejects.toMatchObject({ code: 'PASSAGE_CHANGED' });
    await f.deliver();
    expect(await f.identify('crossed')).toEqual({ state: 'confirmed', replay: false });
    expect(await f.identify('crossed')).toEqual({ state: 'confirmed', replay: true });
    expect(f.pulse).toHaveBeenCalledOnce();
  });
});
