import { beforeEach, describe, expect, it } from 'vitest';
import { zonedInstant } from '../../../shared/zoned.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { selectSignatures } from '../keys/repo-reseal.ts';
import { planSignatureReseal, resealSignatures } from '../keys/reseal-signatures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { expiredSignatures, stillDeletable } from './repo-signature-retention.ts';
import { sweepSignatures } from './signature-retention.ts';
import { getSignature, putSignature, signatureKey } from './signature-store.ts';
import { insertSignedAcceptance, PNG } from './signature-test-fixtures.ts';

const LA = 'America/Los_Angeles';
let kit: ScanKit;
let id: string;
let passId: string;

const ctxOf = (env = kit.env) => createJobContext(env, 'sig-reseal', { clock: kit.clock });
const goTo = (ms: number) => kit.clock.advance(ms - kit.clock.now());
const has = async (gen: number) =>
  (await kit.env.BUCKET.head(signatureKey(kit.org.id, id, gen))) !== null;
const row = () =>
  first<{ gen: number; deleted: number | null; kek: number; dek: unknown; iv: unknown }>(
    kit.env.DB,
    `SELECT signature_gen AS gen, signature_deleted_at AS deleted, kek_version AS kek,
            wrapped_dek AS dek, iv FROM scan_agreement_acceptances WHERE id = ?`,
    [id],
  );
const bytes = (v: unknown) =>
  v instanceof Uint8Array
    ? v
    : v instanceof ArrayBuffer
      ? new Uint8Array(v)
      : Uint8Array.from(v as number[]);
const reseal = async () => {
  const ring = await loadKekRing(kit.env);
  const rows = await selectSignatures(kit.env.DB, null, 10);
  const steps = await planSignatureReseal(ctxOf(), ring, rows);
  return steps.flatMap((s) => (s.write ? [s.write] : []));
};

beforeEach(async () => {
  kit = await setupScanKit();
  await run(kit.env.DB, 'DELETE FROM scan_agreement_acceptances');
  await run(kit.env.DB, "DELETE FROM settings WHERE key LIKE 'kiosk.signature%'");
  await run(
    kit.env.DB,
    'INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1)',
    [`org:${kit.org.id}`, 'org.timeZone', JSON.stringify(LA)],
  );
  clearSettingsCache(kit.env.DB);
  const templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  passId = (await kit.scanPass(templateId)).id;
  const [agreement, version] = [kit.fx.ids.id(), kit.fx.ids.id()];
  id = kit.fx.ids.id();
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, kit.org.id],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, kit.org.id],
  );
  await insertSignedAcceptance(ctxOf(), {
    id,
    orgId: kit.org.id,
    passId,
    versionId: version,
    acceptedAt: zonedInstant('2026-06-10', '12:00', LA),
    retentionDays: 7,
  });
});

describe('signature reseal', () => {
  it('moves to the next generation under a fresh data key; the old object is gone', async () => {
    const before = await row();
    const writes = await reseal();
    expect([...(await resealSignatures(ctxOf(), writes))]).toEqual([id]);
    const after = await row();
    expect(after?.gen).toBe(2);
    expect(bytes(after?.dek)).not.toEqual(bytes(before?.dek));
    expect(await has(1)).toBe(false);
    const png = await getSignature(ctxOf(), {
      orgId: kit.org.id,
      acceptanceId: id,
      gen: 2,
      kekVersion: after?.kek ?? 0,
      wrappedDek: bytes(after?.dek),
      iv: bytes(after?.iv),
    });
    expect(Array.from(png ?? [])).toEqual(Array.from(PNG));
  });

  it('a lost compare-and-set deletes the new object and leaves the original readable', async () => {
    const writes = await reseal();
    const before = await row();
    await run(
      kit.env.DB,
      'UPDATE scan_agreement_acceptances SET signature_deleted_at = 1 WHERE id = ?',
      [id],
    );
    expect((await resealSignatures(ctxOf(), writes)).size).toBe(0);
    expect(await has(2)).toBe(false);
    expect(await has(1)).toBe(true);
    expect((await row())?.gen).toBe(before?.gen);
  });

  it('a reseal racing a retention delete leaves no object and no live row', async () => {
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    let raced = false;
    const racing = {
      ...kit.env,
      BUCKET: new Proxy(kit.env.BUCKET, {
        get: (t, p) => {
          if (p !== 'delete') return Reflect.get(t, p, t).bind?.(t) ?? Reflect.get(t, p, t);
          return async (keys: string | string[]) => {
            if (!raced) {
              raced = true;
              await resealSignatures(ctxOf(), await reseal());
            }
            return t.delete(keys);
          };
        },
      }),
    };
    await sweepSignatures(ctxOf(racing as typeof kit.env));
    expect(raced).toBe(true);
    expect((await row())?.deleted).toBeNull();
    expect(await has(2)).toBe(true);
    await sweepSignatures(ctxOf());
    expect((await row())?.deleted).not.toBeNull();
    expect(await has(1)).toBe(false);
    expect(await has(2)).toBe(false);
  });

  it('refuses a second signature for an acceptance that already has key data', async () => {
    await expect(
      putSignature(ctxOf(), { orgId: kit.org.id, acceptanceId: id, png: PNG }),
    ).rejects.toThrow('already holds a signature');
  });

  it('the orphan sweep removes a generation no row names, once a day old', async () => {
    const stale = signatureKey(kit.org.id, id, 3);
    await run(kit.env.DB, 'UPDATE scan_agreement_acceptances SET accepted_at = ? WHERE id = ?', [
      Date.now(),
      id,
    ]);
    await kit.env.BUCKET.put(stale, new Uint8Array([1]));
    goTo(Date.now() + 2 * 24 * 3_600_000);
    await sweepSignatures(ctxOf());
    expect(await kit.env.BUCKET.head(stale)).toBeNull();
    expect(await has(1)).toBe(true);
  });

  it('re-checks holds and generation right before each delete', async () => {
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    const db = kit.env.DB;
    const q = {
      orgId: kit.org.id,
      passDays: 365,
      days: 7,
      cutoff: zonedInstant('2026-06-25', '00:00', LA),
      afterId: '',
      limit: 10,
    };
    const rows = await expiredSignatures(db, q);
    expect(rows.map((r) => r.id)).toEqual([id]);
    expect(await stillDeletable(db, kit.org.id, rows)).toHaveLength(1);
    await run(
      db,
      "INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, ?, 'platform', 'p', 'r', 1)",
      [kit.fx.ids.id(), kit.org.id, passId],
    );
    expect(await stillDeletable(db, kit.org.id, rows)).toEqual([]);
  });
});
