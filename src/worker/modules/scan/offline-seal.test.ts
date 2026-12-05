import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import vector from '../../../shared/scan-offline-seal-vector.json';
import { credentialAad, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { all, first, run } from '../../platform/db.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { act, kit, setupActionFixture } from './act-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { openSealed } from './offline-seal.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { insertSealKey } from './repo-offline-seal.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const enc = new TextEncoder();

/** What a door does: an ephemeral pair, ECDH to the session's key, HKDF, one AES-GCM seal. */
async function seal(spki: string, kid: string, code: string, aad: string) {
  const eph = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const server = await crypto.subtle.importKey(
    'spki',
    fromBase64(spki) as BufferSource,
    ECDH,
    false,
    [],
  );
  const secret = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: server } as unknown as SubtleCryptoDeriveKeyAlgorithm,
    (eph as CryptoKeyPair).privateKey,
    256,
  );
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(0),
      info: enc.encode(`scan-offline-seal.v1|${kid}`),
    },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
      aes,
      enc.encode(code),
    ),
  );
  const epk = new Uint8Array(
    (await crypto.subtle.exportKey('raw', (eph as CryptoKeyPair).publicKey)) as ArrayBuffer,
  );
  return { kid, epk: toBase64(epk), iv: toBase64(iv), ct: toBase64(ct) };
}

const sessionSeal = async (headers: Record<string, string>) => {
  const body = (await (await kit.get(headers, '/session')).json()) as {
    offlineSeal?: { kid: string; spki: string };
  };
  return body.offlineSeal;
};

const sealed = async (
  s: { kid: string; spki: string },
  scannerId: string,
  idempotencyKey: string,
  code: string,
) => ({
  idempotencyKey,
  sealed: await seal(s.spki, s.kid, code, `${scannerId}|${idempotencyKey}`),
  method: 'camera' as const,
  clientTs: kit.clock.now(),
  door: 'unverified' as const,
});

/** A read the door made online and confirms after a reload: sealed, with no `door`. */
const resent = async (...a: Parameters<typeof sealed>) => {
  const { door: _door, ...item } = await sealed(...a);
  return item;
};

describe('offline seal', () => {
  it('opens a sealed item through act like a plain code (allowed)', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    expect(s).toBeDefined();
    if (!s) return;
    const k = key();
    const res = await batchOf(
      await batch(scanner.headers, [await sealed(s, scanner.id, k, pass.scanCode ?? '')]),
    );
    expect(res.items[0]?.outcome.kind).toBe('ok');
    expect(res.items[0]).not.toHaveProperty('unreadable');
    expect(await sessionSeal(scanner.headers)).toEqual(s);
  });

  it('records a sealed item for another scanner or item as unreadable and admits nothing (refusal)', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const wrongScanner = await sealed(s, 'another-scanner', key(), pass.scanCode ?? '');
    const k = key();
    const wrongItem = {
      ...(await sealed(s, scanner.id, k, pass.scanCode ?? '')),
      idempotencyKey: key(),
    };
    const tampered = await sealed(s, scanner.id, key(), pass.scanCode ?? '');
    const ct = fromBase64(tampered.sealed.ct);
    ct[0] = (ct[0] ?? 0) ^ 1;
    tampered.sealed.ct = toBase64(ct);
    const items = [wrongScanner, wrongItem, tampered];
    const res = await batchOf(await batch(scanner.headers, items));
    for (const r of res.items) {
      expect(r).toMatchObject({ unreadable: true });
      expect(r.outcome.kind).not.toBe('ok');
    }
    const scans = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?',
      [pass.id],
    );
    expect(scans[0]?.n).toBe(0);
    const recorded = await all<{ k: string }>(
      kit.env.DB,
      'SELECT idempotency_key AS k FROM scan_offline_reads WHERE scanner_id = ?',
      [scanner.id],
    );
    expect(recorded.map((r) => r.k).sort()).toEqual(items.map((i) => i.idempotencyKey).sort());
  });

  it('kills every ciphertext when the scanner is revoked (refusal)', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const queued = await sealed(s, scanner.id, key(), pass.scanCode ?? '');
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      scanner.id,
    ]);
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_seal_keys WHERE scanner_id = ?', [
        scanner.id,
      ]),
    ).toBeNull();
    // A fresh scanner of the same org cannot open it either: the key is per device.
    const other = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const res = await batchOf(await batch(other.headers, [queued]));
    expect(res.items[0]).toMatchObject({ unreadable: true });
  });

  it('two session reads at once leave one key, and both answers carry it', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const [a, b] = await Promise.all([sessionSeal(scanner.headers), sessionSeal(scanner.headers)]);
    const rows = await all<{ kid: string }>(
      kit.env.DB,
      'SELECT kid FROM scan_offline_seal_keys WHERE scanner_id = ?',
      [scanner.id],
    );
    expect(rows).toHaveLength(1);
    for (const s of [a, b]) expect(!s || s.kid === rows[0]?.kid).toBe(true);
  });

  it('keeps plain code items working, and gives every paired door a key, stop mode included', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const res = await batchOf(await batch(scanner.headers, [item(pass.scanCode ?? '')]));
    expect(res.items[0]?.outcome.kind).toBe('ok');
    const off = await kit.scanner({ templateIds: [tpl] });
    expect(await sessionSeal(off.headers)).toBeDefined();
  });

  it('records a seal for another key id as unreadable, with its own reason (refusal)', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    const wrongKid = {
      idempotencyKey: k,
      sealed: await seal(s.spki, 'other-kid', pass.scanCode ?? '', `${scanner.id}|${k}`),
      method: 'camera' as const,
      clientTs: kit.clock.now(),
      door: 'unverified' as const,
    };
    const res = await batchOf(await batch(scanner.headers, [wrongKid]));
    expect(res.items[0]).toMatchObject({ unreadable: true });
    const [row] = await all<{ reason: string }>(
      kit.env.DB,
      'SELECT reason FROM scan_offline_reads WHERE idempotency_key = ?',
      [k],
    );
    expect(row?.reason).toBe('unreadable');
  });

  it('answers a replayed unsure key with the first online answer and no second scan', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    const online = await act(
      scanner.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      {
        idempotencyKey: k,
      },
    );
    expect(online.status).toBe(200);
    const res = await batchOf(
      await batch(scanner.headers, [await sealed(s, scanner.id, k, pass.scanCode ?? '')]),
    );
    expect(res.items[0]?.outcome).toMatchObject({ kind: 'ok', replay: true });
    const scans = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE pass_id = ?',
      [pass.id],
    );
    expect(scans[0]?.n).toBe(1);
  });

  it('confirms an online read after a reload with its first answer, and records nothing offline', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    await act(
      scanner.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k },
    );
    const res = await batchOf(
      await batch(scanner.headers, [await resent(s, scanner.id, k, pass.scanCode ?? '')]),
    );
    expect(res.items[0]?.outcome).toMatchObject({ kind: 'ok', replay: true });
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_reads WHERE idempotency_key = ?', [
        k,
      ]),
    ).toBeNull();
  });

  it('leaves an online read that never landed unanswered: not acted on, not recorded', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    const res = await batchOf(
      await batch(scanner.headers, [await resent(s, scanner.id, k, pass.scanCode ?? '')]),
    );
    expect(res.items).toEqual([]);
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scans WHERE pass_id = ?', [pass.id]),
    ).toBeNull();
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_reads WHERE idempotency_key = ?', [
        k,
      ]),
    ).toBeNull();
  });

  it('confirms an online read on a Stop door with its first answer, and marks nothing offline', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    await act(
      scanner.headers,
      { code: pass.scanCode ?? '', method: 'camera' },
      { idempotencyKey: k },
    );
    const res = await batchOf(
      await batch(scanner.headers, [await resent(s, scanner.id, k, pass.scanCode ?? '')]),
    );
    expect(res.items[0]?.outcome).toMatchObject({ kind: 'ok', replay: true });
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_reads WHERE idempotency_key = ?', [
        k,
      ]),
    ).toBeNull();
    const rows = await all<{ n: number; offline: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n, MAX(offline) AS offline FROM scans WHERE pass_id = ?',
      [pass.id],
    );
    expect(rows[0]).toEqual({ n: 1, offline: 0 });
  });

  /** An online read of `code`, then the door confirms it from a reload two hours later, past the floor. */
  async function lateConfirm(tpl: string, code: (at: number) => Promise<string>) {
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    const k = key();
    const scanCode = await code(TEST_NOW);
    await act(scanner.headers, { code: scanCode, method: 'camera' }, { idempotencyKey: k });
    const confirm = await resent(s, scanner.id, k, scanCode);
    kit.clock.set(TEST_NOW + 2 * 3_600_000);
    await run(kit.env.DB, 'UPDATE scanners SET contact_at = ? WHERE id = ?', [
      kit.clock.now() - 60_000,
      scanner.id,
    ]);
    return batchOf(await batch(scanner.headers, [confirm]));
  }

  it('confirms a landed rolling read with its first answer, not rolling_failed', async () => {
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    const rolling = await seedRolling(kit, pass, 600);
    const res = await lateConfirm(tpl, (at) => rolling.code('G', at));
    expect(res.items[0]?.outcome).toMatchObject({ kind: 'ok', replay: true });
  });

  it('logs nothing about contact for a confirm of an online read', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const tpl = await ticketTemplate();
    const pass = await kit.scanPass(tpl);
    await lateConfirm(tpl, async () => pass.scanCode ?? '');
    const lines = info.mock.calls.map((c) => String(c[0]));
    info.mockRestore();
    expect(lines.filter((l) => l.includes('read_before_contact'))).toEqual([]);
  });

  it.each(['pending', 'failed'])(
    'does not reopen a %s claim through a confirm: no answer, no offline read',
    async (state) => {
      const tpl = await ticketTemplate();
      const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
      const pass = await kit.scanPass(tpl);
      const s = await sessionSeal(scanner.headers);
      if (!s) throw new Error('no seal');
      const k = key();
      await act(
        scanner.headers,
        { code: pass.scanCode ?? '', method: 'camera' },
        { idempotencyKey: k },
      );
      await run(kit.env.DB, 'UPDATE scans SET state = ? WHERE idempotency_key = ?', [state, k]);
      kit.clock.set(TEST_NOW + 60_000);
      const res = await batchOf(
        await batch(scanner.headers, [await resent(s, scanner.id, k, pass.scanCode ?? '')]),
      );
      expect(res.items).toEqual([]);
      const row = await first<{ state: string }>(
        kit.env.DB,
        'SELECT state FROM scans WHERE idempotency_key = ?',
        [k],
      );
      expect(row?.state).toBe(state);
      expect(
        await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_reads WHERE idempotency_key = ?', [
          k,
        ]),
      ).toBeNull();
    },
  );

  it('fails the batch, and keeps the queue on the device, when the stored key cannot be unwrapped', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const s = await sessionSeal(scanner.headers);
    if (!s) throw new Error('no seal');
    await run(
      kit.env.DB,
      'UPDATE scan_offline_seal_keys SET ciphertext = zeroblob(32) WHERE scanner_id = ?',
      [scanner.id],
    );
    const k = key();
    const res = await batch(scanner.headers, [await sealed(s, scanner.id, k, pass.scanCode ?? '')]);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(
      await first(kit.env.DB, 'SELECT 1 AS x FROM scan_offline_reads WHERE idempotency_key = ?', [
        k,
      ]),
    ).toBeNull();
  });

  it('refuses an item with both or neither of code and sealed', async () => {
    const scanner = await kit.scanner({ settings: LIST });
    const both = { ...item('X'), sealed: { kid: 'k', epk: 'a', iv: 'b', ct: 'c' } };
    const { code: _code, ...none } = item('X');
    expect((await batch(scanner.headers, [both])).status).toBe(422);
    expect((await batch(scanner.headers, [none])).status).toBe(422);
  });

  it('refuses a tag item that carries sealed and no code', async () => {
    const scanner = await kit.scanner({ settings: LIST });
    const { code: _code, ...plain } = item('X');
    const tagged = {
      ...plain,
      sealed: { kid: 'k', epk: 'a', iv: 'b', ct: 'c' },
      tag: { sealed: 'x', entryHash: null },
    };
    expect((await batch(scanner.headers, [tagged])).status).toBe(422);
  });

  it('shared vector: the server opens the fixed seal under its own stored key', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    await run(
      kit.env.DB,
      `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, settings, time_zone, token_prefix, token_hash, csrf_secret, paired_at, created_at, updated_at)
       SELECT ?, org_id, mode, kind, device_role, 'Vector', settings, time_zone, 'vector00', 'vector-hash', csrf_secret, paired_at, created_at, updated_at
       FROM scanners WHERE id = ?`,
      [vector.scannerId, scanner.id],
    );
    const ctx = createServiceContext(kit.env, { clock: kit.clock });
    const envelope = await encryptSecret(
      await loadKekRing(kit.env),
      JSON.stringify(vector.serverPrivateJwk),
      credentialAad(vector.scannerId, kit.org.id, 'scan-offline-seal.v1'),
    );
    await insertSealKey(
      kit.env.DB,
      { id: vector.scannerId, orgId: kit.org.id, mode: 'live' },
      { kid: vector.kid, spki: vector.spki, envelope, now: kit.clock.now() },
    );
    const actor = {
      orgId: kit.org.id,
      scanner: { id: vector.scannerId, orgId: kit.org.id },
    } as unknown as ScanActor;
    expect(await openSealed(ctx, actor, vector.idempotencyKey, vector)).toBe(vector.code);
    expect(await openSealed(ctx, actor, key(), vector)).toBeNull();
  });
});
