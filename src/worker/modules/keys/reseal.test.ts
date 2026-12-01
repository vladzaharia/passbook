import { describe, expect, it } from 'vitest';
import {
  type Fixtures,
  fixtures,
  makeEnv,
  makeOrg,
  makePass,
  makeTemplate,
} from '../../../../test/helpers/index.ts';
import {
  credentialAad,
  decryptSecretText,
  encryptSecret,
  loadKekRing,
} from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createLogger } from '../../platform/log.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { readSystemValue } from '../settings/repo.ts';
import { hasResealStatement, resealSelect } from './repo-reseal.ts';
import { MAX_RACES, resealEnvelopes } from './reseal.ts';
import { RESEAL_CURSOR, RESEAL_DONE, type ResealDone } from './reseal-request.ts';
import { resealStatus } from './reseal-status.ts';
import { interceptBatch, refuseRow } from './reseal-test-fixtures.ts';
import { CAPTURE_TABLE, ENVELOPE_TABLES, PLACES } from './rewrap-tables.ts';

const kek = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));
const hex = (b: ArrayBuffer | undefined) => Buffer.from(new Uint8Array(b ?? [])).toString('hex');
type Line = { event: string; code?: string; [k: string]: unknown };

function jobOf(env: AppEnv, f: Fixtures) {
  const lines: Line[] = [];
  const log = createLogger({}, { sink: (line) => lines.push(JSON.parse(line) as Line) });
  return { ctx: createJobContext(env, 'test', { clock: f.clock, log }), lines };
}
const codes = (lines: Line[]) => lines.map((l) => l.code);

async function untilDone(env: AppEnv, f: Fixtures, max = 80) {
  const out: Line[] = [];
  for (let i = 0; i < max; i++) {
    const { ctx, lines } = jobOf(env, f);
    await resealEnvelopes(ctx);
    out.push(...lines);
    if (codes(lines).includes('KEK_RESEAL_DONE')) return out;
  }
  throw new Error(`the reseal did not finish: ${JSON.stringify(out.slice(-6))}`);
}

async function setup() {
  const base = await makeEnv({ KEK_V1: kek(1) });
  const f = fixtures(base);
  // D1 storage lasts for the whole file: each case starts without the previous one's state.
  await run(base.DB, "DELETE FROM settings WHERE scope = 'system' AND key IN (?, ?)", [
    RESEAL_CURSOR,
    RESEAL_DONE,
  ]);
  const org = await makeOrg(f);
  const { resolved: template, registry } = makeTemplate();
  await makePass(f, { orgId: org.id, template, registry });
  const ring1 = await loadKekRing(base);
  const v2 = { ...base, KEK_V2: kek(2), KEK_RESEAL: '2' } as AppEnv;
  return { f, org, base, v2, ring1 };
}
type Kit = Awaited<ReturnType<typeof setup>>;

const aadOf = (kit: Kit, id: string) => credentialAad(id, kit.org.id, 'connector');

async function insertCredential(kit: Kit, id: string, text: string, aadId = id) {
  const e = await encryptSecret(kit.ring1, text, aadOf(kit, aadId));
  await run(
    kit.f.env.DB,
    `INSERT INTO credentials (id, org_id, kind, kek_version, iv, wrapped_dek, ciphertext, created_at)
     VALUES (?, ?, 'connector', ?, ?, ?, ?, 1)`,
    [id, kit.org.id, e.kekVersion, e.iv, e.wrappedDek, e.ciphertext],
  );
}

type Row = {
  kek_version: number;
  iv: ArrayBuffer;
  wrapped_dek: ArrayBuffer;
  ciphertext: ArrayBuffer;
};
const credential = (db: D1Database, id: string) =>
  first<Row>(db, 'SELECT kek_version, iv, wrapped_dek, ciphertext FROM credentials WHERE id = ?', [
    id,
  ]);
const envelope = (r: Row | null) => ({
  kekVersion: r?.kek_version ?? 0,
  iv: new Uint8Array(r?.iv ?? []),
  wrappedDek: new Uint8Array(r?.wrapped_dek ?? []),
  ciphertext: new Uint8Array(r?.ciphertext ?? []),
});

describe('keys.reseal', () => {
  it('waits for the KEK it is asked for, and refuses a value that is not a version', async () => {
    const kit = await setup();
    const early = { ...kit.base, KEK_RESEAL: '2' } as AppEnv;
    const waiting = jobOf(early, kit.f);
    await resealEnvelopes(waiting.ctx);
    expect(waiting.lines).toEqual([]);
    expect(await resealStatus(early, early.DB, 1)).toMatchObject({ resealState: 'waiting' });
    const bad = jobOf({ ...kit.v2, KEK_RESEAL: 'two' } as AppEnv, kit.f);
    await resealEnvelopes(bad.ctx);
    expect(codes(bad.lines)).toEqual(['KEK_RESEAL_INVALID']);
    expect(await readSystemValue(kit.base.DB, RESEAL_CURSOR)).toBeNull();
  });

  it('reseals under a fresh DEK, audits start and finish, and runs once per request', async () => {
    const kit = await setup();
    const db = kit.f.env.DB;
    await insertCredential(kit, 'rs-a', 'alpha');
    const before = await credential(db, 'rs-a');
    const lines = await untilDone(kit.v2, kit.f);
    expect(codes(lines)).toContain('KEK_RESEAL_STARTED');
    const after = await credential(db, 'rs-a');
    expect(after?.kek_version).toBe(2);
    for (const col of ['iv', 'wrapped_dek', 'ciphertext'] as const)
      expect(hex(after?.[col])).not.toBe(hex(before?.[col]));
    const v2only = await loadKekRing({ KEK_V2: kek(2) });
    expect(await decryptSecretText(v2only, envelope(after), aadOf(kit, 'rs-a'))).toBe('alpha');
    // The old DEK (opened with the old KEK) does not open the new ciphertext.
    const hybrid = { ...envelope(after), kekVersion: 1, wrappedDek: envelope(before).wrappedDek };
    await expect(decryptSecretText(kit.ring1, hybrid, aadOf(kit, 'rs-a'))).rejects.toThrow();
    const done = (await readSystemValue(db, RESEAL_DONE)) as ResealDone;
    expect(done).toMatchObject({ request: '2', kekVersion: 2, failed: 0, remaining: {} });
    expect(done.resealed).toBeGreaterThan(1);
    const audit = await all<{ action: string }>(
      db,
      "SELECT action FROM audit_log WHERE action LIKE 'keys.reseal%' ORDER BY id",
    );
    expect(audit.map((a) => a.action)).toEqual(['keys.reseal_started', 'keys.reseal_completed']);
    expect(await resealStatus(kit.v2, db, 2)).toMatchObject({
      resealState: 'done',
      resealFailed: 0,
      resealRemaining: 0,
      resealKek: 2,
    });
    // Safe to run again: a finished request does nothing.
    const again = jobOf(kit.v2, kit.f);
    await resealEnvelopes(again.ctx);
    expect(again.lines).toEqual([]);
    expect(hex((await credential(db, 'rs-a'))?.ciphertext)).toBe(hex(after?.ciphertext));
    // A tagged request sweeps again under the same KEK.
    const tagged = { ...kit.v2, KEK_RESEAL: '2:b' } as AppEnv;
    await untilDone(tagged, kit.f);
    const swept = await credential(db, 'rs-a');
    expect(swept?.kek_version).toBe(2);
    expect(hex(swept?.ciphertext)).not.toBe(hex(after?.ciphertext));
    expect(await decryptSecretText(v2only, envelope(swept), aadOf(kit, 'rs-a'))).toBe('alpha');
    expect(await resealStatus(tagged, db, 2)).toMatchObject({
      resealState: 'done',
      resealRequest: '2:b',
    });
  });

  it('fails closed on a request that is not <version> or <version>:<tag>', async () => {
    const kit = await setup();
    for (const value of ['2:', '2:B', '0', '2:b:c', ' 2', '2.0', 'v2', '2:toolongtagabcdefg']) {
      const env = { ...kit.v2, KEK_RESEAL: value } as AppEnv;
      const bad = jobOf(env, kit.f);
      await resealEnvelopes(bad.ctx);
      expect(codes(bad.lines), value).toEqual(['KEK_RESEAL_INVALID']);
      expect(await resealStatus(env, kit.base.DB, 2), value).toMatchObject({
        resealState: 'invalid',
      });
    }
    expect(await readSystemValue(kit.base.DB, RESEAL_CURSOR)).toBeNull();
  });

  it('skips a row whose write keeps failing, counts it, and finishes', async () => {
    const kit = await setup();
    const db = kit.f.env.DB;
    for (const id of ['rs-ok-1', 'rs-ok-2', 'rs-stuck']) await insertCredential(kit, id, id);
    const env = { ...kit.v2, DB: refuseRow(kit.v2.DB, 'rs-stuck') } as AppEnv;
    const lines = await untilDone(env, kit.f);
    expect(lines.find((l) => l.code === 'KEK_RESEAL_WRITE_FAILED')).toMatchObject({
      table: 'credentials',
      id: 'rs-stuck',
    });
    expect((await credential(db, 'rs-stuck'))?.kek_version).toBe(1);
    for (const id of ['rs-ok-1', 'rs-ok-2'])
      expect((await credential(db, id))?.kek_version).toBe(2);
    expect(await readSystemValue(db, RESEAL_DONE)).toMatchObject({ failed: 1 });
    await run(db, "DELETE FROM credentials WHERE id = 'rs-stuck'");
  });

  it('writes reseal marks from the reseal repo only', () => {
    const sources = import.meta.glob(['../../**/*.ts', '!../../**/*.test.ts'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>;
    const naming = Object.entries(sources)
      .filter(([, text]) => text.includes('key_reseal_marks'))
      .map(([file]) => file);
    // The org-lifecycle and authority registries only classify the table; nothing else may name it.
    expect(naming.sort()).toEqual([
      '../../platform/authority-part-tables.ts',
      '../org-lifecycle/repo-plan.ts',
      './repo-reseal.ts',
    ]);
  });

  it('resumes after an interrupted run without losing or repeating a row', async () => {
    const kit = await setup();
    for (let i = 0; i < 30; i++) await insertCredential(kit, `rs-int-${i}`, `v${i}`);
    const env = {
      ...kit.v2,
      DB: interceptBatch(kit.v2.DB, async () => {
        throw new Error('interrupted');
      }),
    } as AppEnv;
    const first = jobOf(env, kit.f);
    await resealEnvelopes(first.ctx);
    expect(codes(first.lines)).toContain('KEK_RESEAL_FAILED');
    expect(await resealStatus(kit.v2, kit.v2.DB, 2)).toMatchObject({ resealErrors: 1 });
    expect(JSON.stringify(first.lines)).not.toContain('v1');
    await untilDone(kit.v2, kit.f);
    const ring = await loadKekRing({ KEK_V2: kek(2) });
    for (let i = 0; i < 30; i++) {
      const row = await credential(kit.f.env.DB, `rs-int-${i}`);
      expect(row?.kek_version).toBe(2);
      expect(await decryptSecretText(ring, envelope(row), aadOf(kit, `rs-int-${i}`))).toBe(`v${i}`);
    }
    const done = (await readSystemValue(kit.f.env.DB, RESEAL_DONE)) as ResealDone;
    const cursor = (await readSystemValue(kit.f.env.DB, RESEAL_CURSOR)) as { total: number };
    expect(done.resealed + done.failed).toBe(cursor.total);
  });

  it('never writes stale plaintext over a row written concurrently', async () => {
    const kit = await setup();
    const db = kit.f.env.DB;
    await insertCredential(kit, '0-race', 'old secret');
    const env = {
      ...kit.v2,
      DB: interceptBatch(kit.v2.DB, async (n) => {
        if (n > 2) return;
        const fresh = await encryptSecret(
          await loadKekRing(kit.v2),
          'new secret',
          aadOf(kit, '0-race'),
        );
        await run(
          db,
          'UPDATE credentials SET kek_version = ?, iv = ?, wrapped_dek = ?, ciphertext = ? WHERE id = ?',
          [fresh.kekVersion, fresh.iv, fresh.wrappedDek, fresh.ciphertext, '0-race'],
        );
      }),
    } as AppEnv;
    const first = jobOf(env, kit.f);
    await resealEnvelopes(first.ctx);
    expect(first.lines.find((l) => l.code === 'KEK_RESEAL_RUN')?.raced).toBeGreaterThan(0);
    await untilDone(kit.v2, kit.f);
    const ring = await loadKekRing({ KEK_V2: kek(2) });
    expect(
      await decryptSecretText(ring, envelope(await credential(db, '0-race')), aadOf(kit, '0-race')),
    ).toBe('new secret');
    expect(((await readSystemValue(db, RESEAL_DONE)) as ResealDone).failed).toBe(0);
    expect(MAX_RACES).toBeGreaterThan(1);
  });

  it('counts and logs a row that does not open, leaves it as it was, and finishes', async () => {
    const kit = await setup();
    const db = kit.f.env.DB;
    await insertCredential(kit, 'rs-bad', 'unreadable', 'some-other-id');
    await insertCredential(kit, 'rs-good', 'readable');
    const before = await credential(db, 'rs-bad');
    const lines = await untilDone(kit.v2, kit.f);
    const bad = lines.find((l) => l.code === 'KEK_RESEAL_UNREADABLE');
    expect(bad).toMatchObject({ table: 'credentials', ids: ['rs-bad'] });
    expect(JSON.stringify(lines)).not.toContain('unreadable"');
    expect(hex((await credential(db, 'rs-bad'))?.ciphertext)).toBe(hex(before?.ciphertext));
    expect((await credential(db, 'rs-good'))?.kek_version).toBe(2);
    const done = (await readSystemValue(db, RESEAL_DONE)) as ResealDone;
    expect(done).toMatchObject({ failed: 1, remaining: { '1': 1 } });
    expect(await resealStatus(kit.v2, db, 2)).toMatchObject({
      resealState: 'done',
      resealFailed: 1,
      resealRemaining: 1,
    });
    await run(db, "DELETE FROM credentials WHERE id = 'rs-bad'");
  });

  it('has a reseal for every place the rewrap registers', () => {
    // A place added to rewrap-tables.ts without a reseal statement and select fails here.
    for (const { table } of PLACES) {
      expect(hasResealStatement(table), table).toBe(true);
      expect(resealSelect(table), table).toMatch(/ AS iv\b.* AS ciphertext\b/s);
    }
    expect(hasResealStatement('not_a_place')).toBe(false);
    expect(ENVELOPE_TABLES).toEqual([...PLACES.map((p) => p.table), CAPTURE_TABLE]);
  });
});
