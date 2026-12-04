import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import vector from '../../../shared/scan-offline-seal-vector.json';
import { all, first, run } from '../../platform/db.ts';
import { fromBase64, toBase64 } from '../../platform/ids.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { batch, batchOf, item, LIST, ticketTemplate } from './offline-test-fixtures.ts';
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
});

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

  it('keeps plain code items working, and takes no key when offline is off', async () => {
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const res = await batchOf(await batch(scanner.headers, [item(pass.scanCode ?? '')]));
    expect(res.items[0]?.outcome.kind).toBe('ok');
    const off = await kit.scanner({ templateIds: [tpl] });
    expect(await sessionSeal(off.headers)).toBeUndefined();
  });

  it('refuses an item with both or neither of code and sealed', async () => {
    const scanner = await kit.scanner({ settings: LIST });
    const both = { ...item('X'), sealed: { kid: 'k', epk: 'a', iv: 'b', ct: 'c' } };
    const { code: _code, ...none } = item('X');
    expect((await batch(scanner.headers, [both])).status).toBe(422);
    expect((await batch(scanner.headers, [none])).status).toBe(422);
  });

  it('shared vector: the fixed seal opens to its code under its own key', async () => {
    const priv = await crypto.subtle.importKey('jwk', vector.serverPrivateJwk, ECDH, false, [
      'deriveBits',
    ]);
    const pub = await crypto.subtle.importKey(
      'raw',
      fromBase64(vector.epk) as BufferSource,
      ECDH,
      false,
      [],
    );
    const secret = await crypto.subtle.deriveBits(
      { name: 'ECDH', public: pub } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      priv,
      256,
    );
    const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
    const aes = await crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(0),
        info: enc.encode(`scan-offline-seal.v1|${vector.kid}`),
      },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: fromBase64(vector.iv) as BufferSource,
        additionalData: enc.encode(vector.aad),
      },
      aes,
      fromBase64(vector.ct) as BufferSource,
    );
    expect(new TextDecoder().decode(plain)).toBe(vector.code);
  });
});
