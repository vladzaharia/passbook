import { beforeEach, describe, expect, it } from 'vitest';
import { zonedInstant } from '../../../shared/zoned.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { sweepSignatures } from './signature-retention.ts';
import { putSignature, signatureKey } from './signature-store.ts';

const LA = 'America/Los_Angeles';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
let kit: ScanKit;
let templateId: string;

const ctxOf = (env = kit.env) => createJobContext(env, 'sig-retention', { clock: kit.clock });
const setting = async (key: string, value: string, orgId = kit.org.id) => {
  await run(
    kit.env.DB,
    'INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1)',
    [`org:${orgId}`, key, value],
  );
  clearSettingsCache(kit.env.DB);
};
const goTo = (ms: number) => kit.clock.advance(ms - kit.clock.now());

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  await setting('org.timeZone', JSON.stringify(LA));
});

/** An acceptance with its signature object, as the walk-in stores it. */
async function signed(at: number, scannerId: string | null, passId?: string) {
  const pass = passId ? { id: passId } : await kit.scanPass(templateId);
  const [agreement, version, id] = [kit.fx.ids.id(), kit.fx.ids.id(), kit.fx.ids.id()];
  const orgId = kit.org.id;
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, orgId],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, orgId],
  );
  const key = await putSignature(ctxOf(), orgId, id, PNG);
  await run(
    kit.env.DB,
    `INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, scanner_id, signer_role, typed_name, signature_key)
     VALUES (?, ?, 'live', ?, ?, ?, ?, 'self', 'Pat', ?)`,
    [id, orgId, pass.id, version, at, scannerId, key],
  );
  return { id, passId: pass.id };
}
const state = async (id: string) => {
  const row = await first<{ d: number | null }>(
    kit.env.DB,
    'SELECT signature_deleted_at AS d FROM scan_agreement_acceptances WHERE id = ?',
    [id],
  );
  return {
    deleted: row?.d != null,
    object: (await kit.env.BUCKET.head(signatureKey(kit.org.id, id))) !== null,
  };
};

describe('signature retention', () => {
  it('counts days in the org zone: kept at 23:59 local, gone at local midnight', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 30 });
    const a = await signed(zonedInstant('2026-06-10', '12:00', LA), k.id);
    goTo(zonedInstant('2026-07-10', '23:59', LA));
    await sweepSignatures(ctxOf());
    expect(await state(a.id)).toEqual({ deleted: false, object: true });
    goTo(zonedInstant('2026-07-11', '00:00', LA));
    await sweepSignatures(ctxOf());
    expect(await state(a.id)).toEqual({ deleted: true, object: false });
  });

  it('caps the kiosk days at the pass retention and defaults to it', async () => {
    await setting('retention.visitorsDays', '30');
    const long = await pairKiosk(kit, templateId, { signatureRetentionDays: 365 });
    const none = await pairKiosk(kit, templateId, {});
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const [a, b] = [await signed(at, long.id), await signed(at, none.id)];
    goTo(zonedInstant('2026-07-12', '12:00', LA));
    await sweepSignatures(ctxOf());
    expect((await state(a.id)).deleted).toBe(true);
    expect((await state(b.id)).deleted).toBe(true);
  });

  it('keeps what a shorter kiosk setting has not yet expired, and an acceptance with no kiosk follows the pass', async () => {
    const short = await pairKiosk(kit, templateId, { signatureRetentionDays: 7 });
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const [a, orphan] = [await signed(at, short.id), await signed(at, null)];
    goTo(zonedInstant('2026-06-20', '12:00', LA));
    await sweepSignatures(ctxOf());
    expect((await state(a.id)).deleted).toBe(true);
    expect((await state(orphan.id)).deleted).toBe(false);
  });

  it('skips an org under a hold and a held pass', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 7 });
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const [a, b] = [await signed(at, k.id), await signed(at, k.id)];
    await run(
      kit.env.DB,
      "INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, ?, 'platform', 'p', 'r', 1)",
      [kit.fx.ids.id(), kit.org.id, a.passId],
    );
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    await sweepSignatures(ctxOf());
    expect((await state(a.id)).deleted).toBe(false);
    expect((await state(b.id)).deleted).toBe(true);
    await run(
      kit.env.DB,
      "INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, NULL, 'platform', 'p', 'r', 1)",
      [kit.fx.ids.id(), kit.org.id],
    );
    const c = await signed(at, k.id);
    await sweepSignatures(ctxOf());
    expect((await state(a.id)).deleted).toBe(false);
    expect((await state(c.id)).deleted).toBe(false);
  });

  it('retries after an R2 failure and counts a missing object as deleted', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 7 });
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const [a, gone] = [await signed(at, k.id), await signed(at, k.id)];
    await kit.env.BUCKET.delete(signatureKey(kit.org.id, gone.id));
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    const failing = {
      ...kit.env,
      BUCKET: new Proxy(kit.env.BUCKET, {
        get: (t, p) =>
          p === 'delete'
            ? () => Promise.reject(new Error('r2 down'))
            : (Reflect.get(t, p, t).bind?.(t) ?? Reflect.get(t, p, t)),
      }),
    };
    await sweepSignatures(ctxOf(failing as typeof kit.env));
    expect((await state(a.id)).deleted).toBe(false);
    expect((await state(gone.id)).deleted).toBe(false);
    await sweepSignatures(ctxOf());
    expect(await state(a.id)).toEqual({ deleted: true, object: false });
    expect((await state(gone.id)).deleted).toBe(true);
  });
});
