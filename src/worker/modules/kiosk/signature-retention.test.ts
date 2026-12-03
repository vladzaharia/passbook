import { beforeEach, describe, expect, it } from 'vitest';
import { zonedInstant } from '../../../shared/zoned.ts';
import { first, run } from '../../platform/db.ts';
import { createLogger } from '../../platform/log.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { readSystemValue } from '../settings/repo.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';
import { orgsWithOldSignatures } from './repo-signature-retention.ts';
import { sweepSignatures } from './signature-retention.ts';
import { signatureKey } from './signature-store.ts';
import { insertSignedAcceptance, PNG } from './signature-test-fixtures.ts';

const LA = 'America/Los_Angeles';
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
  // Storage lasts for the file: leftovers of earlier cases and their cursors would crowd this org out.
  await run(kit.env.DB, 'DELETE FROM scan_agreement_acceptances');
  await run(kit.env.DB, "DELETE FROM settings WHERE key LIKE 'kiosk.signature%'");
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  await setting('org.timeZone', JSON.stringify(LA));
});

/** An acceptance with its signature object, as the walk-in stores it. */
async function signed(
  at: number,
  scannerId: string | null,
  passId?: string,
  retentionDays?: number,
) {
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
  await insertSignedAcceptance(ctxOf(), {
    id,
    orgId,
    passId: pass.id,
    versionId: version,
    acceptedAt: at,
    scannerId,
    png: PNG,
    retentionDays,
  });
  return { id, passId: pass.id };
}
const state = async (id: string) => {
  const row = await first<{ d: number | null; o: string | null }>(
    kit.env.DB,
    'SELECT signature_deleted_at AS d, signature_object AS o FROM scan_agreement_acceptances WHERE id = ?',
    [id],
  );
  return {
    deleted: row?.d != null,
    object: row?.o
      ? (await kit.env.BUCKET.head(signatureKey(kit.org.id, id, row.o))) !== null
      : false,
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
    const goneRow = await first<{ k: string }>(
      kit.env.DB,
      'SELECT signature_key AS k FROM scan_agreement_acceptances WHERE id = ?',
      [gone.id],
    );
    await kit.env.BUCKET.delete(goneRow?.k as string);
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

  it('uses the days stored on the acceptance, not a later kiosk setting', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 365 });
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const a = await signed(at, k.id, undefined, 7);
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    await sweepSignatures(ctxOf());
    expect((await state(a.id)).deleted).toBe(true);
  });

  it('visits only orgs with an old unheld signature, resuming after the stored org', async () => {
    const db = kit.env.DB;
    const at = zonedInstant('2026-06-10', '12:00', LA);
    await signed(at, null);
    const now = zonedInstant('2026-06-11', '12:00', LA);
    expect(
      await orgsWithOldSignatures(db, { after: '', now, limit: 10, platformDays: null }),
    ).toEqual([kit.org.id]);
    expect(
      await orgsWithOldSignatures(db, { after: kit.org.id, now, limit: 10, platformDays: null }),
    ).toEqual([]);
    expect(
      await orgsWithOldSignatures(db, { after: '', now: at, limit: 10, platformDays: null }),
    ).toEqual([]);
    await run(
      db,
      "INSERT INTO retention_holds (id, org_id, pass_id, placed_by_kind, placed_by, reason, created_at) VALUES (?, ?, NULL, 'platform', 'p', 'r', 1)",
      [kit.fx.ids.id(), kit.org.id],
    );
    expect(
      await orgsWithOldSignatures(db, { after: '', now, limit: 10, platformDays: null }),
    ).toEqual([]);
  });

  it('skips an org whose signatures are not yet past their stored days', async () => {
    const at = zonedInstant('2026-06-10', '12:00', LA);
    await signed(at, null, undefined, 30);
    const db = kit.env.DB;
    const soon = zonedInstant('2026-06-20', '12:00', LA);
    expect(
      await orgsWithOldSignatures(db, { after: '', now: soon, limit: 10, platformDays: null }),
    ).toEqual([]);
    const later = zonedInstant('2026-07-11', '12:00', LA);
    expect(
      await orgsWithOldSignatures(db, { after: '', now: later, limit: 10, platformDays: null }),
    ).toEqual([kit.org.id]);
  });

  it('lowering the pass retention makes an org due before its stored days', async () => {
    const db = kit.env.DB;
    const at = zonedInstant('2026-06-10', '12:00', LA);
    await signed(at, null, undefined, 365);
    const now = zonedInstant('2026-07-20', '12:00', LA);
    expect(
      await orgsWithOldSignatures(db, { after: '', now, limit: 10, platformDays: null }),
    ).toEqual([]);
    await setting('retention.visitorsDays', '30');
    expect(
      await orgsWithOldSignatures(db, { after: '', now, limit: 10, platformDays: null }),
    ).toEqual([kit.org.id]);
    await run(kit.env.DB, "DELETE FROM settings WHERE key = 'retention.visitorsDays'");
    clearSettingsCache(kit.env.DB);
    expect(
      await orgsWithOldSignatures(db, { after: '', now, limit: 10, platformDays: 30 }),
    ).toEqual([kit.org.id]);
  });

  it('stores a cursor and logs a backlog the org cap leaves', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 7 });
    const at = zonedInstant('2026-06-10', '12:00', LA);
    const seed = await signed(at, k.id);
    // 500 more rows past the cutoff, with no objects: a missing object counts as deleted.
    await run(
      kit.env.DB,
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
       INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, scanner_id, signer_role, typed_name, signature_key)
       SELECT 'bulk-' || i, org_id, mode, pass_id, version_id, accepted_at, scanner_id, signer_role, typed_name, 'x'
         FROM n, scan_agreement_acceptances WHERE id = ?`,
      [seed.id],
    );
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    const lines: { code?: string }[] = [];
    const log = createLogger({}, { sink: (l) => lines.push(JSON.parse(l)) });
    await sweepSignatures(createJobContext(kit.env, 'sig', { clock: kit.clock, log }));
    expect(lines.map((l) => l.code)).toContain('KIOSK_SIGNATURE_RETENTION_BACKLOG');
    expect(await readSystemValue(kit.env.DB, 'kiosk.signatureRetentionCursor')).toBe(kit.org.id);
    await sweepSignatures(ctxOf());
    const left = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM scan_agreement_acceptances WHERE signature_deleted_at IS NULL',
    );
    expect(left?.n).toBe(0);
  });

  it('deletes the object built from the org and acceptance, not the stored key', async () => {
    const k = await pairKiosk(kit, templateId, { signatureRetentionDays: 7 });
    const a = await signed(zonedInstant('2026-06-10', '12:00', LA), k.id);
    await kit.env.BUCKET.put('orgs/other/agreements/victim.sig', new Uint8Array([1]));
    await run(kit.env.DB, 'UPDATE scan_agreement_acceptances SET signature_key = ? WHERE id = ?', [
      'orgs/other/agreements/victim.sig',
      a.id,
    ]);
    goTo(zonedInstant('2026-06-30', '12:00', LA));
    await sweepSignatures(ctxOf());
    expect(await state(a.id)).toEqual({ deleted: true, object: false });
    expect(await kit.env.BUCKET.head('orgs/other/agreements/victim.sig')).not.toBeNull();
  });

  it('removes objects no live acceptance owns, once a day old, and keeps owned ones', async () => {
    const a = await signed(Date.now(), null);
    const orphan = signatureKey(kit.org.id, 'no-row', 'orph');
    await kit.env.BUCKET.put(orphan, new Uint8Array([1]));
    // The listing's upload times are real; the sweep reads the clock, so it must be a day past them.
    goTo(Date.now() + 2 * 24 * 3_600_000);
    await sweepSignatures(ctxOf());
    expect(await kit.env.BUCKET.head(orphan)).toBeNull();
    expect((await state(a.id)).object).toBe(true);
    const fresh = signatureKey(kit.org.id, 'fresh', 'new');
    await kit.env.BUCKET.put(fresh, new Uint8Array([1]));
    goTo(Date.now());
    await sweepSignatures(ctxOf());
    expect(await kit.env.BUCKET.head(fresh)).not.toBeNull();
  });
});
