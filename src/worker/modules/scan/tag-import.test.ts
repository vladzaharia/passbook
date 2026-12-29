import { beforeAll, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import type { TagEvidence, TagImportReceipt } from '../../../shared/contracts/scan-batch-item.ts';
import { ECDH_TAG, sealTagEvidence } from '../../../shared/credential-tag-seal.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { fromBase64Url, toBase64 } from '../../platform/ids.ts';
import { resolveSession } from '../auth/sessions.ts';
import { moveRows, selectEnvelopes } from '../keys/repo-rewrap.ts';
import { planPlace } from '../keys/rewrap-plan.ts';
import { PLACES } from '../keys/rewrap-tables.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { kit, setupActionFixture, tpl } from './act-test-fixtures.ts';
import { seal } from './offline-seal-test-support.ts';
import { batch, LIST } from './offline-test-fixtures.ts';
import { provisionTagSeal } from './tag-import-seal.ts';
import { grantScanMembership, key } from './test-kit.ts';

const org = () => kit.org.id;
let pub: CryptoKey;
beforeAll(async () => {
  await setupActionFixture();
  const user = await makeUser(kit.fx);
  await grantScanMembership(kit.fx, org(), user.id, ['org_admin']);
  const token = await makeSession(kit.fx, {
    userId: user.id,
    roles: ['user'],
    amr: 'oidc',
    authTime: kit.clock.now(),
  });
  const session = await resolveSession(kit.env, kit.clock, token.cookieValue);
  if (!session) throw new Error('Missing issuer session.');
  const admin = await tenantAuthorityOf(kit.ctx, { ...session, mode: 'test' }, org(), 'org:manage');
  if (admin.kind !== 'session') throw new Error('Missing issuer administrator.');
  const { publicKey } = await provisionTagSeal(kit.ctx, admin, 7, kit.clock.now() + 3_600_000);
  pub = await crypto.subtle.importKey(
    'raw',
    fromBase64Url(publicKey) as BufferSource,
    ECDH_TAG,
    false,
    [],
  );
});

async function device(mode: 'test' | 'live' = 'test') {
  const scanner = await kit.scanner({ mode, templateIds: [tpl], settings: LIST });
  const row = await first<{ credential_epoch: number }>(
    kit.env.DB,
    'SELECT credential_epoch FROM scanners WHERE id = ?',
    [scanner.id],
  );
  if (!row) throw new Error('No scanner.');
  const item = async (sequence: number, extra: Partial<TagEvidence> = {}) => {
    const idempotencyKey = key();
    const clientTs = kit.clock.now();
    const evidence: TagEvidence = {
      scope: { orgId: org(), mode: 'test', epoch: 1, profile: 'basic', audience: 'door' },
      scannerId: scanner.id,
      generation: row.credential_epoch,
      sequence,
      idempotencyKey,
      clientTs,
      sessionId: null,
      decision: 'refused',
      decidedLevel: 'basic',
      policyDigest: 'a'.repeat(64),
      recordId: null,
      entryHash: null,
      read: { uid: '04aabbccddeeff', tech: 'a', type: 'type2', source: 'native' },
      ...extra,
    };
    const sealed = await sealTagEvidence(
      pub,
      { orgId: org(), mode: 'test', scannerId: scanner.id, idempotencyKey, kid: 7 },
      evidence,
    );
    return {
      idempotencyKey,
      clientTs,
      method: 'nfc',
      code: `t:${evidence.recordId ?? '-'}`,
      door: evidence.decision,
      tag: { entryHash: evidence.entryHash, sealed },
    };
  };
  const send = async (...items: unknown[]) => {
    const r = await batch(scanner.headers, items);
    expect(r.status, await r.clone().text()).toBe(200);
    return (
      (await r.json()) as {
        items: { tag: TagImportReceipt; outcome: { kind: string }; unreadable?: boolean }[];
      }
    ).items;
  };
  return { scanner, send, item };
}

describe('protected NFC imports', () => {
  it('never searches for a t: reference, even with an ordinary code seal', async () => {
    const { scanner, send, item } = await device();
    const raw = await item(1);
    const { tag, ...plain } = raw;
    expect((await batch(scanner.headers, [plain])).status).toBe(422);
    expect(
      (await batch(scanner.headers, [{ ...raw, sealed: { kid: 'k', epk: 'a', iv: 'b', ct: 'c' } }]))
        .status,
    ).toBe(422);
    const session = (await (await kit.get(scanner.headers, '/session')).json()) as {
      offlineSeal: { kid: string; spki: string };
    };
    const { kid, spki } = session.offlineSeal;
    const sealed = await seal(spki, kid, raw.code, `${scanner.id}|${raw.idempotencyKey}`);
    const result = await send({
      idempotencyKey: raw.idempotencyKey,
      clientTs: raw.clientTs,
      method: 'nfc',
      door: 'unverified',
      sealed,
    });
    expect(result[0]?.unreadable).toBe(true);
    expect(result[0]?.outcome.kind).not.toBe('ok');
  });

  it('records corrupted same-device evidence once without upgrading its assurance', async () => {
    const { scanner, item, send } = await device();
    const raw = await item(1);
    const sealed = raw.tag.sealed;
    const offset = sealed.length - 9;
    const corrupt =
      sealed.slice(0, offset) + (sealed[offset] === 'A' ? 'B' : 'A') + sealed.slice(offset + 1);
    const broken = { ...raw, tag: { ...raw.tag, sealed: corrupt } };
    const rejected = await send(broken);
    expect(rejected[0]).toMatchObject({
      unreadable: true,
      tag: { disposition: 'rejected', decidedLevel: null, sequence: null },
    });
    expect(rejected[0]?.outcome.kind).not.toBe('ok');
    expect(await send(broken)).toEqual(rejected);
    expect((await send(await item(2)))[0]?.tag.disposition).toBe('disputed');
    expect(
      await first(kit.env.DB, 'SELECT count(*) AS n FROM scan_offline_reads WHERE scanner_id=?', [
        scanner.id,
      ]),
    ).toEqual({ n: 1 });
  });
  it('records the first disposition once and quarantines conflicting replays', async () => {
    const { scanner, send, item } = await device();
    const firstItem = await item(1);
    const original = await send(firstItem);
    expect(original[0]?.tag).toEqual({
      disposition: 'rejected',
      decidedLevel: 'basic',
      sequence: 1,
      sunCheck: null,
    });
    expect(await send(firstItem)).toEqual(original);
    const rows = await first(
      kit.env.DB,
      'SELECT count(*) AS n FROM scan_offline_reads WHERE scanner_id = ?',
      [scanner.id],
    );
    expect(rows).toEqual({ n: 1 });
    const plain = await send({
      idempotencyKey: firstItem.idempotencyKey,
      clientTs: firstItem.clientTs,
      code: 'abc',
      method: 'camera',
    });
    expect(plain[0]?.outcome.kind).not.toBe('ok');
    const conflict = await send({ ...firstItem, door: 'listed' });
    expect(conflict[0]?.tag.disposition).toBe('disputed');
    expect((await send(await item(2)))[0]?.tag.disposition).toBe('disputed');
  });

  it('keeps gaps pending until the preceding receipt arrives', async () => {
    const { item, send } = await device();
    const gap = await item(2);
    expect((await send(gap))[0]?.tag.disposition).toBe('gap');
    await send(await item(1));
    expect((await send(gap))[0]?.tag.disposition).toBe('rejected');
    const collision = await send(await item(2));
    expect(collision[0]?.tag.disposition).toBe('disputed');
  });

  it('cannot settle a previously authenticated gap under a new pairing', async () => {
    const { scanner, item, send } = await device();
    const previous = await item(2);
    expect((await send(previous))[0]?.tag.disposition).toBe('gap');
    await run(
      kit.env.DB,
      'UPDATE scanners SET credential_epoch = credential_epoch + 1 WHERE id = ?',
      [scanner.id],
    );
    const row = await first<{ credential_epoch: number }>(
      kit.env.DB,
      'SELECT credential_epoch FROM scanners WHERE id = ?',
      [scanner.id],
    );
    if (!row) throw new Error('No scanner.');
    const next = await item(1, { generation: row.credential_epoch });
    expect((await send(next))[0]?.tag.disposition).toBe('rejected');
    const disputed = await send(previous);
    expect(disputed[0]?.tag).toMatchObject({ disposition: 'disputed', sequence: 2 });
    expect(await send(previous)).toEqual(disputed);
    const second = await item(2, { generation: row.credential_epoch });
    expect((await send(second))[0]?.tag).toMatchObject({
      disposition: 'rejected',
      sequence: 2,
    });
  });

  it('does not upgrade deferred SUN or accept a seal moved between devices or modes', async () => {
    const { item, send } = await device();
    const read = await item(1, {
      scope: { orgId: org(), mode: 'test', profile: 'sun', audience: 'door', epoch: 1 },
      read: {
        uid: '04aabbccddeeff',
        tech: 'isodep',
        type: 'type4',
        source: 'native',
        chip: 'NTAG 424 DNA',
      },
    });
    expect((await send(read))[0]?.tag).toMatchObject({
      disposition: 'rejected',
      decidedLevel: 'basic',
      sunCheck: 'missing',
    });
    for (const mode of ['test', 'live'] as const) {
      const wrong = await device(mode);
      expect((await wrong.send(read))[0]?.tag).toMatchObject({
        disposition: 'rejected',
        decidedLevel: null,
        sequence: null,
      });
    }
  });

  it('rewraps the organization seal under the registered AAD without changing its public point', async () => {
    const place = PLACES.find((p) => p.table === 'scan_tag_seal_keys');
    if (!place) throw new Error('Missing rotation inventory.');
    const old = await loadKekRing(kit.env);
    const next = old.current + 1;
    const ring = await loadKekRing({
      ...kit.env,
      [`KEK_V${next}`]: toBase64(new Uint8Array(32).fill(23)),
    });
    const rows = await selectEnvelopes(kit.env.DB, place.table, null, next, 10);
    const plan = await planPlace(ring, place.aad, rows);
    expect(plan.unreadable).toEqual([]);
    expect(plan.moves).toHaveLength(1);
    expect(await moveRows(kit.env.DB, { table: place.table, moves: plan.moves })).toBe(1);
    expect(await moveRows(kit.env.DB, { table: place.table, moves: plan.moves })).toBe(0);
    const row = await first(
      kit.env.DB,
      'SELECT kek_version FROM scan_tag_seal_keys WHERE org_id = ?',
      [org()],
    );
    expect(row).toEqual({ kek_version: next });
    Object.assign(kit.env, { [`KEK_V${next}`]: toBase64(new Uint8Array(32).fill(23)) });
    const { item, send } = await device();
    expect((await send(await item(1)))[0]?.tag.decidedLevel).toBe('basic');
  });

  it('recovers only the position of a recent receipt whose recipient expired after capture', async () => {
    const { item, send } = await device();
    const a = await item(1);
    const b = await item(2);
    const start = kit.clock.now();
    try {
      kit.clock.advance(3_600_000);
      const firstRead = await send(a);
      expect(firstRead[0]?.tag).toMatchObject({ disposition: 'rejected', sequence: 1 });
      expect(await send(a)).toEqual(firstRead);
      expect((await send(b))[0]?.tag).toMatchObject({ disposition: 'rejected', sequence: 2 });
    } finally {
      kit.clock.set(start);
    }
  });

  it('keeps a lost acknowledgement stable and refuses a revoked seal', async () => {
    const { item, send } = await device();
    const a = await item(1);
    const b = await item(2);
    const result = await send(a);
    const pending = await device();
    const gap = await pending.item(2);
    const before = await pending.send(gap);
    expect(before[0]?.tag.disposition).toBe('gap');
    const ready = await device();
    const readyGap = await ready.item(2);
    expect((await ready.send(readyGap))[0]?.tag.disposition).toBe('gap');
    await ready.send(await ready.item(1));
    await run(kit.env.DB, 'UPDATE scan_tag_seal_keys SET revoked_at = ? WHERE org_id = ?', [
      kit.clock.now(),
      org(),
    ]);
    expect(await send(a)).toEqual(result);
    const settled = await ready.send(readyGap);
    expect(settled[0]?.tag).toMatchObject({ disposition: 'rejected', sequence: 2 });
    expect(await ready.send(readyGap)).toEqual(settled);
    expect(await pending.send(gap)).toEqual(before);
    expect((await pending.send(await pending.item(1)))[0]?.tag.sequence).toBeNull();
    expect((await pending.send(gap))[0]?.tag).toMatchObject({
      disposition: 'disputed',
      sequence: 2,
    });
    expect((await send(b))[0]?.tag).toMatchObject({
      disposition: 'rejected',
      decidedLevel: null,
      sequence: null,
    });
  });
});
