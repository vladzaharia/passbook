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
const prefix = () => `orgs/${kit.org.id}/agreements/${id}.`;
const objects = async () =>
  (await kit.env.BUCKET.list({ prefix: prefix() })).objects.map((o) => o.key);
const row = () =>
  first<{ object: string; deleted: number | null; kek: number; dek: unknown; iv: unknown }>(
    kit.env.DB,
    `SELECT signature_object AS object, signature_deleted_at AS deleted, kek_version AS kek,
            wrapped_dek AS dek, iv FROM scan_agreement_acceptances WHERE id = ?`,
    [id],
  );
const envAfterPut = (hook: () => Promise<void>) => {
  let done = false;
  return {
    ...kit.env,
    BUCKET: new Proxy(kit.env.BUCKET, {
      get: (t, p) => {
        if (p !== 'put') return Reflect.get(t, p, t).bind?.(t) ?? Reflect.get(t, p, t);
        return async (...args: Parameters<typeof t.put>) => {
          const r = await t.put(...args);
          if (!done) {
            done = true;
            await hook();
          }
          return r;
        };
      },
    }),
  } as typeof kit.env;
};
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
  it('a row another run moved after it was read is a lost race, not a failed row', async () => {
    const ring = await loadKekRing(kit.env);
    const stale = await selectSignatures(kit.env.DB, null, 10);
    expect([...(await resealSignatures(ctxOf(), await reseal()))]).toEqual([id]);
    const steps = await planSignatureReseal(ctxOf(), ring, stale);
    expect(steps).toEqual([{ pk: id, write: null, moved: true }]);
  });

  it('moves to a new object under a fresh data key; the old object is gone', async () => {
    const before = await row();
    const writes = await reseal();
    expect([...(await resealSignatures(ctxOf(), writes))]).toEqual([id]);
    const after = await row();
    expect(after?.object).not.toBe(before?.object);
    expect(bytes(after?.dek)).not.toEqual(bytes(before?.dek));
    expect(await objects()).toEqual([signatureKey(kit.org.id, id, after?.object as string)]);
    const png = await getSignature(ctxOf(), {
      orgId: kit.org.id,
      acceptanceId: id,
      object: after?.object as string,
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
    expect(await objects()).toEqual([signatureKey(kit.org.id, id, before?.object as string)]);
    expect((await row())?.object).toBe(before?.object);
  });

  it.each([
    ['the first plan finishes inside the second', [0, 1]],
    ['the second plan finishes inside the first', [1, 0]],
  ])('two overlapping reseals leave one readable object, %s', async (_name, [outer, inner]) => {
    const plans = [await reseal(), await reseal()];
    const racing = envAfterPut(async () => {
      expect([...(await resealSignatures(ctxOf(), plans[inner as number] ?? []))]).toEqual([id]);
    });
    expect((await resealSignatures(ctxOf(racing), plans[outer as number] ?? [])).size).toBe(0);
    const after = await row();
    expect(await objects()).toEqual([signatureKey(kit.org.id, id, after?.object as string)]);
    const png = await getSignature(ctxOf(), {
      orgId: kit.org.id,
      acceptanceId: id,
      object: after?.object as string,
      kekVersion: after?.kek ?? 0,
      wrappedDek: bytes(after?.dek),
      iv: bytes(after?.iv),
    });
    expect(Array.from(png ?? [])).toEqual(Array.from(PNG));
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
    expect(await objects()).toHaveLength(1);
    await sweepSignatures(ctxOf());
    expect((await row())?.deleted).not.toBeNull();
    expect(await objects()).toEqual([]);
  });

  it('refuses a second signature for an acceptance that already has key data', async () => {
    await expect(
      putSignature(ctxOf(), { orgId: kit.org.id, acceptanceId: id, png: PNG }),
    ).rejects.toThrow('already holds a signature');
  });

  it('a put under another org never sees or claims another org acceptance row', async () => {
    const before = await row();
    const other = await putSignature(ctxOf(), { orgId: 'other-org', acceptanceId: id, png: PNG });
    expect(other.signatureKey.startsWith('orgs/other-org/')).toBe(true);
    expect((await row())?.object).toBe(before?.object);
  });

  it('the orphan sweep removes a crashed put leftover, once a day old, never the live object', async () => {
    const live = signatureKey(kit.org.id, id, (await row())?.object as string);
    const stale = signatureKey(kit.org.id, id, 'crashed');
    await run(kit.env.DB, 'UPDATE scan_agreement_acceptances SET accepted_at = ? WHERE id = ?', [
      Date.now(),
      id,
    ]);
    await kit.env.BUCKET.put(stale, new Uint8Array([1]));
    goTo(Date.now() + 2 * 24 * 3_600_000);
    await sweepSignatures(ctxOf());
    expect(await kit.env.BUCKET.head(stale)).toBeNull();
    expect(await objects()).toEqual([live]);
  });

  it('putSignature racing itself for one acceptance leaves one object and one winner', async () => {
    const other = kit.fx.ids.id();
    await run(
      kit.env.DB,
      `INSERT INTO scan_agreement_acceptances (id, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name)
       SELECT ?, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name
         FROM scan_agreement_acceptances WHERE id = ?`,
      [other, id],
    );
    const input = { orgId: kit.org.id, acceptanceId: other, png: PNG };
    const results = await Promise.allSettled([
      putSignature(ctxOf(), input),
      putSignature(ctxOf(), input),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const winner = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<
      Awaited<ReturnType<typeof putSignature>>
    >;
    const listed = await kit.env.BUCKET.list({ prefix: `orgs/${kit.org.id}/agreements/${other}.` });
    expect(listed.objects.map((o) => o.key)).toEqual([winner.value.signatureKey]);
    const held = await first<{ o: string }>(
      kit.env.DB,
      'SELECT signature_object AS o FROM scan_agreement_acceptances WHERE id = ?',
      [other],
    );
    expect(held?.o).toBe(winner.value.object);
  });

  it('re-checks holds and object right before each delete', async () => {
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
