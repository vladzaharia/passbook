import { beforeAll, describe, expect, it } from 'vitest';
import { stagePendingCredentialTransfer } from '../../../../test/helpers/credential-transfer.ts';
import { all, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { putMemberPhoto } from '../passes/member-photo.ts';
import { encoded } from '../passes/member-photo-test-fixtures.ts';
import { passArtPrefix } from '../passes/pass-art-prefix.ts';
import { sweepTransferAssetGc } from '../passes/transfer-asset-gc.ts';
import { placeHold } from './holds.ts';
import { dailyPhotos } from './jobs.ts';
import { DAY } from './policy.ts';
import { readReceipts } from './receipt-service.ts';
import { type RetentionKit, retentionKit } from './retention-test-fixtures.ts';

let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});
const ctx = () => rk.kit.ctx;
const sweep = () => dailyPhotos(createJobContext(rk.kit.env, 'cron', { clock: rk.kit.clock }));
const db = () => rk.kit.env.DB;
const system = { type: 'system' as const, id: null };

/** A pass with a stored photo, voided `age` days ago unless `status` says otherwise. */
async function photoPass(orgId: string, age: number, status: 'voided' | 'active' = 'voided') {
  const pass = await rk.kit.pass({ orgId });
  await putMemberPhoto(ctx(), system, pass.id, { png: encoded, includeInPass: false }, orgId);
  const at = rk.kit.clock.now() - age * DAY;
  await run(db(), 'UPDATE passes SET status = ?, modified_at = ? WHERE id = ?', [
    status,
    at,
    pass.id,
  ]);
  await run(db(), 'UPDATE member_photos SET updated_at = ? WHERE pass_id = ?', [at, pass.id]);
  // The test's own UPDATE staged a rollback candidate a real, settled photo would not have.
  await run(db(), 'DELETE FROM pass_transfer_asset_candidates WHERE pass_id = ?', [pass.id]);
  const row = (
    await all<{ r2_key: string }>(db(), 'SELECT r2_key FROM member_photos WHERE pass_id = ?', [
      pass.id,
    ])
  )[0];
  // The composed artwork carries the photo, so it must go with it.
  const art = `${passArtPrefix(orgId, pass.id)}k@2x.png`;
  await rk.kit.env.BUCKET.put(art, new Uint8Array([1]));
  return { id: pass.id, key: row?.r2_key as string, art };
}
const rowCount = async (passId: string) =>
  (await all(db(), 'SELECT 1 FROM member_photos WHERE pass_id = ?', [passId])).length;
const inR2 = async (key: string) => (await rk.kit.env.BUCKET.head(key)) !== null;

describe('photos sweep', () => {
  it('removes expired photos of voided passes with their objects, and writes a receipt', async () => {
    const o = await rk.org();
    const old = await photoPass(o.orgId, 60);
    const fresh = await photoPass(o.orgId, 5);
    const live = await photoPass(o.orgId, 60, 'active');
    expect(await inR2(old.key)).toBe(true);
    await sweep();
    expect(await rowCount(old.id)).toBe(0);
    expect(await inR2(old.key)).toBe(false);
    expect(await inR2(old.art)).toBe(false);
    expect(await inR2(fresh.art)).toBe(true);
    expect(await rowCount(fresh.id)).toBe(1);
    expect(await rowCount(live.id)).toBe(1);
    const receipts = await readReceipts(ctx(), null, 'photos');
    expect(receipts.length).toBeGreaterThan(0);
    expect(receipts.every((r) => r.verified)).toBe(true);
  });

  it('also removes the photo of an active pass whose expiry is past the cutoff', async () => {
    const o = await rk.org();
    const expired = await photoPass(o.orgId, 60, 'active');
    const valid = await photoPass(o.orgId, 60, 'active');
    const expiry = async (passId: string, daysAgo: number) =>
      run(
        db(),
        `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
         VALUES (?, 99, '1', '{}', json_object('expirationDate', strftime('%Y-%m-%dT%H:%M:%SZ', ? / 1000, 'unixepoch')), 'admin', ?)`,
        [passId, rk.kit.clock.now() - daysAgo * DAY, rk.kit.clock.now()],
      );
    await expiry(expired.id, 45);
    await expiry(valid.id, -45);
    await sweep();
    expect(await rowCount(expired.id)).toBe(0);
    expect(await rowCount(valid.id)).toBe(1);
  });

  it('keeps a held org and a held pass, and sweeps them after release', async () => {
    const heldOrg = await rk.org();
    const orgPhoto = await photoPass(heldOrg.orgId, 60);
    const mixed = await rk.org();
    const heldPass = await photoPass(mixed.orgId, 60);
    const freePass = await photoPass(mixed.orgId, 60);
    const admin = await rk.platform();
    await placeHold(ctx(), heldOrg.orgId, { reason: 'inquiry' }, { kind: 'platform', admin });
    await placeHold(
      ctx(),
      mixed.orgId,
      { passId: heldPass.id, reason: 'dispute' },
      { kind: 'platform', admin },
    );
    await sweep();
    expect(await rowCount(orgPhoto.id)).toBe(1);
    expect(await inR2(orgPhoto.key)).toBe(true);
    expect(await rowCount(heldPass.id)).toBe(1);
    expect(await inR2(heldPass.key)).toBe(true);
    expect(await rowCount(freePass.id)).toBe(0);
  });

  it('keeps the photo deleted and queues the object when the post-commit delete fails', async () => {
    const o = await rk.org();
    const old = await photoPass(o.orgId, 60);
    const bucket = rk.kit.env.BUCKET;
    const realDelete = bucket.delete.bind(bucket);
    // The artwork goes before the commit; the photo object after it.
    bucket.delete = async (keys) => {
      if (Array.isArray(keys)) return realDelete(keys);
      throw new Error('R2 down');
    };
    try {
      await sweep();
    } finally {
      bucket.delete = realDelete;
    }
    expect(await rowCount(old.id)).toBe(0);
    expect(await inR2(old.art)).toBe(false);
    expect(await inR2(old.key)).toBe(true);
    expect(
      await all(db(), 'SELECT 1 FROM pass_transfer_asset_gc WHERE r2_key = ?', [old.key]),
    ).toHaveLength(1);
    expect(
      await all(db(), 'SELECT 1 FROM pass_transfer_asset_candidates WHERE r2_key = ?', [old.key]),
    ).toHaveLength(0);
    // Past every lease: the cleanup job must not restore the photo, and it removes the object.
    rk.kit.clock.advance(10 * 60_000);
    await sweepTransferAssetGc(ctx());
    expect(await rowCount(old.id)).toBe(0);
    expect(await inR2(old.key)).toBe(false);
  });

  it('keeps the photo rows when the artwork cannot be deleted, and removes both the next day', async () => {
    const o = await rk.org();
    const old = await photoPass(o.orgId, 60);
    const bucket = rk.kit.env.BUCKET;
    const realDelete = bucket.delete.bind(bucket);
    bucket.delete = async () => {
      throw new Error('R2 down');
    };
    try {
      await sweep();
    } finally {
      bucket.delete = realDelete;
    }
    expect(await rowCount(old.id)).toBe(1);
    expect(await inR2(old.art)).toBe(true);
    await sweep();
    expect(await rowCount(old.id)).toBe(0);
    expect(await inR2(old.art)).toBe(false);
    expect(await inR2(old.key)).toBe(false);
  });

  it('leaves a photo whose pass has a pending credential transfer', async () => {
    const o = await rk.org();
    const p = await photoPass(o.orgId, 60);
    await stagePendingCredentialTransfer(db(), p.id, {
      id: rk.kit.fx.ids.id(),
      token: rk.kit.fx.ids.token(),
      now: rk.kit.clock.now(),
    });
    await sweep();
    expect(await rowCount(p.id)).toBe(1);
  });
});
