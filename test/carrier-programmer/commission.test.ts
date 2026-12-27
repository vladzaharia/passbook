import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addSeal } from '../../src/worker/modules/nfc/carrier-programmer/repo.ts';
import {
  type Custody,
  exchange,
  rotateCustody,
} from '../../src/worker/modules/nfc/carrier-programmer/service.ts';
import {
  expireIssuerHolds,
  qualifyStation,
  stationExchange,
} from '../../src/worker/modules/nfc/carrier-programmer/station.ts';
import { countingRandom } from '../../src/worker/modules/nfc/ntag424/sim/fixtures.ts';
import { TagLostError } from '../../src/worker/modules/nfc/ntag424/sim/state.ts';
import { Ntag424Sim } from '../../src/worker/modules/nfc/ntag424/sim/tag.ts';
import { hex, unhex } from '../../src/worker/modules/nfc/program-seal.ts';
import { tagRef } from '../../src/worker/modules/nfc/tag-ref.ts';
import { ManualClock } from '../../src/worker/platform/clock.ts';
import { credentialAad, encryptSecret, loadKekRing } from '../../src/worker/platform/crypto.ts';
import { first, run } from '../../src/worker/platform/db.ts';
import { randomBytes, sha256Hex, toBase64 } from '../../src/worker/platform/ids.ts';
import schema from './custody.sql?raw';
import worker from './worker.ts';

vi.mock(
  '../../src/worker/modules/nfc/ntag424/originality.ts',
  () => import('../../src/worker/modules/nfc/program-originality-test-fixtures.ts'),
);

const clock = new ManualClock();
const privateDb = (env as unknown as Record<string, D1Database>).KEYSET_TEST_DB_31 as D1Database;
const root = { KEK_V1: toBase64(randomBytes(32)) };
const ring = { KEK_V1: toBase64(randomBytes(32)) };
let ctx: Custody;
let seq = 0;
beforeAll(async () => {
  await privateDb.prepare(schema).run();
  ctx = {
    inventory: env.DB,
    privateDb,
    clock,
    ring: await loadKekRing(ring),
    referenceRoot: root,
    host: 'passbook.mobile',
    issuer: 'issuer',
  };
  for (const version of [1, 2]) {
    const id = `issuer:stock:${version}`;
    const meta = await encryptSecret(
      ctx.ring,
      randomBytes(16),
      credentialAad(id, null, 'carrier:meta:0'),
    );
    await addSeal(privateDb, id, 'meta', 0, meta);
  }
});

async function fixture(prior?: { sim: Ntag424Sim; auth: { job: string } }) {
  const n = ++seq;
  const sim =
    prior?.sim ??
    new Ntag424Sim({
      uid: Uint8Array.of(4, 5, 6, 7, 8, 9, n),
      random: countingRandom(),
      isoInSession: 'refuse',
    });
  const auth = {
    job: `job-${n}`,
    station: 'station',
    operator: 'operator',
    lease: hex(randomBytes(32)),
  };
  const { ref } = await tagRef(root, ctx.issuer, 'live', hex(sim.tag.uid));
  await run(
    env.DB,
    `INSERT INTO carrier_programs
    (id, issuer_ref, lot_ref, station_ref, operator_ref, target_ref, keyset_ref, key_version, slug,
    lease_digest, expires_at, prior_job_id) VALUES (?, ?, 'lot', ?, ?, ?, 'stock', ?, 'k0000001', ?, ?, ?)`,
    [
      auth.job,
      ctx.issuer,
      auth.station,
      auth.operator,
      ref,
      prior ? 2 : 1,
      await sha256Hex(auth.lease),
      clock.now() + 600_000,
      prior?.auth.job ?? null,
    ],
  );
  const status = () =>
    first<{ state: string; revision: number; receipt_digest: string | null }>(
      env.DB,
      'SELECT state, revision, receipt_digest FROM carrier_programs WHERE id = ?',
      [auth.job],
    );
  const call = (operation: string, revision: number, replies: string[] = []) =>
    exchange(ctx, { ...auth, revision, operation, replies });
  async function relay(revision = 0, until?: string) {
    let step = await call('discover', revision);
    while ('apdus' in step && step.state !== until) {
      if (step.state === 'image') sim.reattach();
      const replies = [];
      for (const apdu of step.apdus) replies.push(hex(await sim.transceive(unhex(apdu))));
      step = await call(step.state === 'discover' ? 'start' : 'continue', step.revision, replies);
    }
    return step;
  }
  return { auth, sim, status, call, relay };
}

describe('restricted issuer commissioning', () => {
  it('exposes no public ingress and rejects an alternate station or target', async () => {
    expect(worker.fetch().status).toBe(404);
    const f = await fixture();
    const request = { ...f.auth, operation: 'discover', revision: 0, replies: [] };
    await expect(exchange(ctx, { ...request, station: 'other' })).rejects.toThrow();
    await expect(exchange(ctx, { ...request, lease: 'ab'.repeat(32) })).rejects.toThrow();
    await expect(exchange(ctx, { ...request, operator: 'other' })).rejects.toThrow();
    const other = await fixture();
    const found = await f.call('discover', 0);
    if (!('apdus' in found)) throw new Error('Discovery required.');
    const replies = [];
    for (const command of found.apdus)
      replies.push(hex(await other.sim.transceive(unhex(command))));
    await expect(f.call('start', 0, replies)).rejects.toThrow();
    expect((await f.status())?.state).toBe('prepared');
  });

  it('requires fresh K0 proof after the script and refuses a stale challenge', async () => {
    const f = await fixture();
    const stage = await f.relay(0, 'prove');
    if (!('apdus' in stage)) throw new Error('Proof required.');
    expect((await f.status())?.state).toBe('quarantined');
    await expect(f.call('continue', stage.revision, ['9100'])).rejects.toThrow();
    await expect(f.call('recover', stage.revision)).rejects.toThrow();
    expect((await f.status())?.receipt_digest).toBeNull();
  });

  it('commissions only the expected files and recovers a lost final response without another write', async () => {
    const f = await fixture();
    const result = await f.relay();
    expect(result.state).toBe('commissioned');
    expect(await f.call('recover', 0)).toEqual(result);
    expect(await f.status()).toMatchObject({
      state: 'commissioned',
      receipt_digest: expect.any(String),
    });
    const seals = await privateDb
      .prepare('SELECT kind FROM carrier_seals WHERE id = ? ORDER BY kind')
      .bind(f.auth.job)
      .all();
    expect(seals.results).toEqual([{ kind: 'admin' }, { kind: 'receipt' }, { kind: 'verifier' }]);
    expect(f.sim.tag.files.get(1)?.data[14]).toBe(0xff);
    expect(f.sim.tag.files.get(3)).toMatchObject({ read: 2, write: 3, rw: 3, change: 0 });
  });

  it.each(['settings', 'image'] as const)(
    'quarantines unexpected %s before release',
    async (step) => {
      const f = await fixture();
      const stage = await f.relay(0, step);
      if (!('apdus' in stage)) throw new Error('Expected read-back.');
      if (step === 'image') f.sim.reattach();
      const file = f.sim.tag.files.get(step === 'settings' ? 3 : 1);
      if (!file) throw new Error('Missing file.');
      if (step === 'settings') file.read = 0xe;
      else file.data[14] = 0;
      const replies = [];
      for (const command of stage.apdus) replies.push(hex(await f.sim.transceive(unhex(command))));
      await expect(f.call('continue', stage.revision, replies)).rejects.toThrow();
      expect((await f.status())?.state).toBe('quarantined');
    },
  );

  it('preserves the intended keys after a tear and requires a fresh field and evidence', async () => {
    const f = await fixture();
    const stage = await f.relay(0, 'script');
    if (!('apdus' in stage)) throw new Error('Expected script.');
    f.sim.tearAt(f.sim.commands + stage.apdus.length);
    await expect(
      (async () => {
        for (const command of stage.apdus) await f.sim.transceive(unhex(command));
      })(),
    ).rejects.toBeInstanceOf(TagLostError);
    expect((await f.status())?.state).toBe('quarantined');
    f.sim.reattach();
    expect((await f.relay(stage.revision)).state).toBe('commissioned');
  });

  it('rekeys with the previous administrator key and requires fresh proof of the new one', async () => {
    const initial = await fixture();
    expect((await initial.relay()).state).toBe('commissioned');
    const rekey = await fixture(initial);
    rekey.sim.reattach();
    const step = await rekey.relay(0, 'prove');
    if (!('apdus' in step)) throw new Error('Proof required.');
    expect((await rekey.status())?.state).toBe('quarantined');
    expect(rekey.sim.tag.versions).toEqual([2, 2, 2, 2, 2]);
    rekey.sim.reattach();
    expect((await rekey.relay(step.revision)).state).toBe('commissioned');
  });

  it.each(['factory', 'probe', 'script', 'prove', 'proof', 'settings', 'image'])(
    'requires a new hold after losing the field at %s',
    async (phase) => {
      const f = await fixture();
      const step = await f.relay(0, phase);
      if (!('apdus' in step)) throw new Error('Expected an incomplete job.');
      expect((await f.status())?.state).toBe('quarantined');
      f.sim.reattach();
      expect((await f.relay(step.revision)).state).toBe('commissioned');
    },
  );

  it('rewraps long-lived custody but counts live sessions until expiry', async () => {
    const f = await fixture();
    const stage = await f.relay(0, 'script');
    if (!('apdus' in stage)) throw new Error('Expected script.');
    ctx.ring = await loadKekRing({ ...ring, KEK_V2: toBase64(randomBytes(32)) });
    expect(await rotateCustody(ctx, 1)).toBeGreaterThan(0);
    clock.advance(60_000);
    expect(await rotateCustody(ctx, 1)).toBe(0);
    await expect(f.call('continue', stage.revision, ['9100'])).rejects.toThrow();
    expect((await f.status())?.state).toBe('quarantined');
  });
});

describe('unreleased station qualification', () => {
  const observed = {
    source: 'simulation' as const,
    model: 'fixture-reader',
    firmware: 'fixture-r1',
    driver: 'simulator',
    host: 'passbook.mobile',
    settings: '0'.repeat(64),
    outcome: 'passed' as const,
  };
  it('records only a scoped read-back, rejects changed evidence and cannot pass a failed model', async () => {
    const f = await fixture();
    await expect(qualifyStation(ctx, f.auth, observed)).rejects.toThrow();
    await f.relay();
    const receipt = await qualifyStation(ctx, f.auth, observed);
    expect(receipt.source).toBe('simulation');
    expect(await qualifyStation(ctx, f.auth, observed)).toEqual(receipt);
    await expect(qualifyStation(ctx, { ...f.auth, operator: 'wrong' }, observed)).rejects.toThrow();
    await expect(
      qualifyStation(ctx, f.auth, { ...observed, host: 'other.test' }),
    ).rejects.toThrow();
    await expect(qualifyStation(ctx, f.auth, { ...observed, firmware: 'wrong' })).rejects.toThrow();
    const interrupted = await fixture();
    await interrupted.relay(0, 'script');
    await qualifyStation(ctx, interrupted.auth, { ...observed, outcome: 'blocked' });
    const other = await fixture();
    await expect(
      stationExchange(ctx, observed, {
        ...other.auth,
        operation: 'discover',
        revision: 0,
        replies: [],
      }),
    ).rejects.toThrow();
    expect((await other.status())?.state).toBe('prepared');
  });
  it('expires an interrupted hold without releasing or discarding the intended keys', async () => {
    const f = await fixture();
    const step = await f.relay(0, 'script');
    expect((await f.status())?.state).toBe('quarantined');
    clock.advance(600_000);
    expect(await expireIssuerHolds(ctx)).toBeGreaterThan(0);
    expect((await f.status())?.state).toBe('revoked');
    if ('revision' in step) await expect(f.call('recover', step.revision)).rejects.toThrow();
    expect(
      await first(privateDb, 'SELECT kind FROM carrier_seals WHERE id=? AND kind=?', [
        f.auth.job,
        'intended',
      ]),
    ).toEqual({ kind: 'intended' });
  });
});
