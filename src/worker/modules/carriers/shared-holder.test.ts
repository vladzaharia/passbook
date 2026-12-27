import { expect, it } from 'vitest';
import { HolderActionSchema, HolderCardsSchema } from '../../../shared/contracts/carriers.ts';
import { first, run } from '../../platform/db.ts';
import { startScanCredentialTransfer } from '../scan/test-kit.ts';
import { cards, controlCard } from './service.ts';
import { loseSharedStock } from './shared-sun.ts';
import { sharedFixture } from './verify-presentation-test-fixtures.ts';

async function attached() {
  const f = await sharedFixture();
  await f.register();
  const pair = await f.paired();
  const { a, b } = await pair.activate();
  const read = async (passId: string) =>
    HolderCardsSchema.parse(await cards(f.ctx, pair.holder, passId));
  const one = a.tenant.pass.id;
  const two = b.tenant.pass.id;
  const firstCard = (await read(one)).sharedCard;
  const other = (await read(two)).sharedCard;
  if (!firstCard || !other) throw new Error('Missing shared card');
  const input = {
    operation: 'shared_unlink' as const,
    bindingId: firstCard.bindingId,
    expectedUserId: pair.holder.userId,
  };
  const change = async (passId: string, body: unknown = input) =>
    controlCard(f.ctx, pair.holder, passId, HolderActionSchema.parse(body));
  return { ...f, pair, one, two, firstCard, other, change, read, input };
}

it('shows distinct pass-local links and unlinks only this pass with no issuer identifier', async () => {
  const f = await attached();
  expect(f.firstCard).toEqual({
    bindingId: expect.any(String),
    linkedAt: expect.any(Number),
    usable: false,
  });
  expect(f.firstCard.bindingId).not.toBe(f.other.bindingId);
  const receipt = await f.pair.finish();
  expect(f.firstCard.bindingId).toBe(receipt.bindingId);
  const listed = JSON.stringify(await f.read(f.one));
  for (const marker of [f.uid, f.mediaId, f.tagId, receipt.assignmentId, f.other.bindingId])
    expect(listed).not.toContain(marker);
  await expect(f.change(f.two)).rejects.toThrow();
  await expect(f.change(f.one, { ...f.input, expectedUserId: f.admin.userId })).rejects.toThrow();
  await expect(
    f.change(f.one, { ...f.input, assignmentId: receipt.assignmentId }),
  ).rejects.toThrow();
  expect(await f.change(f.one)).toEqual({ ok: true });
  await expect(f.change(f.one)).rejects.toThrow();
  await expect(f.pair.finish()).rejects.toThrow();
  expect((await f.read(f.one)).sharedCard).toBeUndefined();
  expect((await f.read(f.two)).sharedCard).toEqual(f.other);
});

it('allows the assigned account to stop the whole card when reader keys are unavailable', async () => {
  const f = await attached();
  f.ctx.env.CARRIER_VERIFIER = {
    reserve: async () => {
      throw new Error('No reads during card management.');
    },
  };
  expect((await f.read(f.one)).sharedCard).toMatchObject({ usable: true });
  await run(
    f.db,
    'UPDATE nfc_tag_keysets SET disabled_at=? WHERE id=(SELECT keyset_id FROM shared_sun_targets WHERE media_id=?)',
    [f.ctx.clock.now(), f.mediaId],
  );
  expect((await f.read(f.one)).sharedCard).toMatchObject({ usable: false });
  const lost = { ...f.input, operation: 'shared_lost' };
  await expect(f.change(f.two, lost)).rejects.toThrow();
  expect(await f.change(f.one, lost)).toEqual({ ok: true });
  expect((await f.read(f.one)).sharedCard).toBeUndefined();
  expect((await f.read(f.two)).sharedCard).toBeUndefined();
  expect(await first(f.db, 'SELECT state FROM shared_sun_media WHERE id=?', [f.mediaId])).toEqual({
    state: 'lost',
  });
  expect(
    await first(
      f.db,
      'SELECT count(*) AS n FROM shared_sun_handles WHERE id IN (?,?) AND ended_at IS NULL',
      [f.input.bindingId, f.other.bindingId],
    ),
  ).toEqual({ n: 0 });
  await expect(f.change(f.two, { ...lost, bindingId: f.other.bindingId })).rejects.toThrow();
});

it('rejects old links after a new owner generation without touching the second pass', async () => {
  const f = await attached();
  await run(f.db, 'INSERT INTO pass_attach_blocks(pass_id,user_id,created_at) VALUES (?,?,?)', [
    f.one,
    f.pair.holder.userId,
    f.ctx.clock.now(),
  ]);
  await run(f.db, 'UPDATE passes SET owner_user_id=NULL WHERE id=?', [f.one]);
  await expect(f.change(f.one, { ...f.input, operation: 'shared_lost' })).rejects.toThrow();
  expect((await f.read(f.two)).sharedCard).toEqual(f.other);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM shared_sun_holder_actions WHERE binding_id=?', [
      f.input.bindingId,
    ]),
  ).toEqual({ n: 0 });
});
it('does not grant card controls during a pending transfer', async () => {
  const f = await attached();
  await startScanCredentialTransfer({ ctx: f.ctx }, f.one);
  await expect(f.read(f.one)).rejects.toThrow();
  await expect(f.change(f.one, { ...f.input, operation: 'shared_lost' })).rejects.toThrow();
  expect((await f.read(f.two)).sharedCard).toEqual(f.other);
});
it('issuer-reported loss releases every current link so the relationships accept replacements', async () => {
  const f = await attached();
  const at = f.ctx.clock.now();
  await loseSharedStock(f.ctx, f.admin, f.mediaId);
  expect(
    await first(
      f.db,
      'SELECT count(*) AS n FROM shared_sun_handles WHERE id IN (?,?) AND ended_at=?',
      [f.firstCard.bindingId, f.other.bindingId, at],
    ),
  ).toEqual({ n: 2 });
  expect((await f.read(f.one)).sharedCard).toBeUndefined();
  expect((await f.read(f.two)).sharedCard).toBeUndefined();
  await expect(f.pair.finish()).rejects.toThrow();
});
