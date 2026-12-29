import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import {
  ALG_P256,
  encodeRecordBody,
  encodeTagRecord,
  issuedFromMs,
} from '../../../../shared/tag-record.ts';
import { P256, recordId, recordSignedInput, TAG_TECH } from '../../../../shared/tag-record-sign.ts';
import { ManualClock } from '../../../platform/clock.ts';
import { loadKekRing } from '../../../platform/crypto.ts';
import { first, run } from '../../../platform/db.ts';
import { randomBytes, sha256Hex, toBase64 } from '../../../platform/ids.ts';
import { selectFile, selectNdefApp, splitResponse } from '../ntag424/apdu.ts';
import { issuerContainer } from '../ntag424/commission.ts';
import { testPlan } from '../ntag424/sim/fixtures.ts';
import { programTag } from '../ntag424/sim/program.ts';
import { RelayServer } from '../ntag424/sim/relay-server.ts';
import { Ntag424Sim } from '../ntag424/sim/tag.ts';
import { bytesToHex } from '../sun.ts';
import { tagRef } from '../tag-ref.ts';
import { type IssuerFilePlan, qualifyIssuerFile, runIssuerTrial } from './issuer-file.ts';

async function specimen(count = 6) {
  const sim = new Ntag424Sim({ isoInSession: 'refuse' });
  const { keys, host, slug, version } = testPlan();
  const hold = {
    send: (command: Uint8Array) => sim.transceive(command),
    reset: () => sim.reattach(),
  };
  await programTag(hold.send, new RelayServer(testPlan()));
  const cc = sim.tag.files.get(1);
  if (!cc) throw new Error('Missing issuer container.');
  cc.data.set(issuerContainer);
  const context = {
    orgId: '00000000-0000-7000-8000-000000000001',
    mode: 'test' as const,
    tech: TAG_TECH.ntag424,
    uid: bytesToHex(sim.tag.uid),
  };
  const nowMs = 1780315200000;
  const header = {
    alg: ALG_P256,
    kid: 1,
    issued: issuedFromMs(nowMs),
    ttlHours: 4,
    serial: 1,
    handle: '1234567890abcdef',
    entries: Array.from({ length: count }, (_, unit) => ({
      catalog: 1,
      product: 10,
      unit,
      startHours: 0,
      durationHours: 1,
    })),
  };
  const pair = await crypto.subtle.generateKey(P256, false, ['sign', 'verify']);
  if (!('publicKey' in pair)) throw new Error('Key pair required.');
  const body = encodeRecordBody(header);
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    recordSignedInput(context, body) as BufferSource,
  );
  const plan: IssuerFilePlan = {
    source: 'simulation',
    profile: 'issuer-local',
    host,
    slug,
    keyVersion: version,
    keys,
    record: {
      ...context,
      nowMs,
      bytes: encodeTagRecord(header, new Uint8Array(signature)),
      keys: () => ({ key: pair.publicKey, alg: ALG_P256 }),
      recognizes: (catalog, product) => catalog === 1 && product === 10,
    },
    recordId: await recordId(context, body),
    lastCounter: sim.tag.readCounter,
    slot: 'empty',
  };
  return { sim, hold, plan };
}

describe('separate optional issuer file', () => {
  it('writes the six-entry image, checks both profiles and denies plain writes', async () => {
    const { sim, hold, plan } = await specimen();
    const receipt = await qualifyIssuerFile(hold, plan);
    expect(receipt).toEqual({
      source: 'simulation',
      counter: plan.lastCounter + 2,
      recordId: plan.recordId,
    });
    const e105 = sim.tag.files.get(3);
    expect(e105).toMatchObject({ option: 3, rw: 15, read: 14, write: 3, change: 0 });
    expect(e105?.data.slice(0, 123)).toEqual(plan.record.bytes);
    expect(e105?.data.slice(123)).toEqual(new Uint8Array(5));
    expect(sim.tag.files.get(1)?.data.slice(21, 23)).toEqual(Uint8Array.of(0, 0x83));
    expect(sim.tag.readCounter).toBe(receipt.counter);
    hold.reset();
    await hold.send(selectNdefApp());
    await hold.send(selectFile(0xe105));
    expect(splitResponse(await hold.send(Uint8Array.of(0, 0xd6, 0, 0, 1, 1))).sw).toBe(0x6982);
    expect(e105?.data.slice(0, 123)).toEqual(plan.record.bytes);
    await expect(qualifyIssuerFile(hold, plan)).rejects.toThrow();
  });
  it('rejects seven entries, shared stock and wrong keys before changing the file', async () => {
    const { sim, hold, plan } = await specimen(7);
    const initial = sim.commands;
    await expect(qualifyIssuerFile(hold, plan)).rejects.toThrow();
    expect(sim.commands).toBe(initial);
    const valid = await specimen();
    await expect(
      qualifyIssuerFile(valid.hold, { ...valid.plan, slug: 'pb-stock' }),
    ).rejects.toThrow();
    for (const slot of [0, 3]) {
      const changed = valid.plan.keys.map((key, index) =>
        index === slot ? new Uint8Array(16).fill(0x22) : key,
      );
      await expect(
        qualifyIssuerFile(valid.hold, { ...valid.plan, keys: changed }),
      ).rejects.toThrow();
      expect(valid.sim.tag.files.get(3)?.data).toEqual(new Uint8Array(128));
    }
    expect(valid.sim.tag.files.get(1)?.data[21]).toBe(0x82);
  });
  it('stops on torn writes, a corrupted read-back or a repeated SUN counter', async () => {
    const { sim, hold, plan } = await specimen();
    let sent = false;
    await expect(
      qualifyIssuerFile(
        {
          ...hold,
          send: async (command) => {
            if (command[1] === 0x8d && !sent) {
              sent = true;
              sim.tearAt(sim.commands + 1);
            }
            return hold.send(command);
          },
        },
        plan,
      ),
    ).rejects.toThrow();
    expect(sent).toBe(true);
    expect(sim.tag.files.get(3)?.read).toBe(2);
    const bad = await specimen();
    await expect(
      qualifyIssuerFile(
        {
          ...bad.hold,
          send: async (command) => {
            const response = await bad.hold.send(command);
            if (command[1] === 0xb0 && command[4] === 128) response[127] = 1;
            return response;
          },
        },
        bad.plan,
      ),
    ).rejects.toThrow();
    const stale = await specimen();
    await expect(
      qualifyIssuerFile(stale.hold, { ...stale.plan, lastCounter: stale.plan.lastCounter + 1 }),
    ).rejects.toThrow();
    expect(stale.sim.tag.files.get(3)?.data).toEqual(new Uint8Array(128));
  });
});

it('journals one approved simulator slot and prevents a torn trial from becoming a release', async () => {
  const { hold, plan } = await specimen();
  const clock = new ManualClock();
  const now = clock.now();
  const root = { KEK_V1: toBase64(randomBytes(32)) };
  const ctx = {
    inventory: env.DB,
    privateDb: env.DB,
    clock,
    ring: await loadKekRing(root),
    referenceRoot: root,
    host: plan.host,
    issuer: plan.record.orgId,
  };
  const identity = {
    station: 'station',
    operator: 'operator',
    job: 'file-test',
    lease: 'a'.repeat(64),
  };
  const { ref } = await tagRef(root, ctx.issuer, 'live', plan.record.uid);
  await run(
    env.DB,
    `INSERT INTO carrier_programs(id,issuer_ref,lot_ref,station_ref,operator_ref,target_ref,
    keyset_ref,key_version,slug,lease_digest,expires_at)
    VALUES(?,?,'lot',?,?,?,'test-stock',?,?,?,?)`,
    [
      identity.job,
      ctx.issuer,
      identity.station,
      identity.operator,
      ref,
      plan.keyVersion,
      plan.slug,
      await sha256Hex(identity.lease),
      now + 60_000,
    ],
  );
  await run(env.DB, `UPDATE carrier_programs SET state='quarantined',revision=1 WHERE id=?`, [
    identity.job,
  ]);
  await run(
    env.DB,
    `UPDATE carrier_programs SET state='commissioned',revision=2,counter=1,receipt_digest=? WHERE id=?`,
    ['b'.repeat(64), identity.job],
  );
  await run(
    env.DB,
    `INSERT INTO carrier_station_evidence(
    id,job_id,issuer_ref,lot_ref,station_ref,operator_ref,reader_model,firmware,host,driver,
    settings_digest,receipt_digest,proof_digest,source,result,recorded_at)
    VALUES(?,?,?,'lot',?,?,'sim','sim',?,'sim',?,?,?,'simulation','passed',?)`,
    [
      identity.job,
      identity.job,
      ctx.issuer,
      identity.station,
      identity.operator,
      ctx.host,
      'a'.repeat(64),
      'b'.repeat(64),
      'c'.repeat(64),
      now,
    ],
  );
  await expect(
    runIssuerTrial(ctx, { ...identity, operator: 'foreign' }, hold, plan),
  ).rejects.toThrow();
  await expect(
    runIssuerTrial(
      ctx,
      identity,
      {
        ...hold,
        send: async (command) => {
          const reply = await hold.send(command);
          if (command[1] === 0xb0 && command[4] === 128) reply[127] = 1;
          return reply;
        },
      },
      plan,
    ),
  ).rejects.toThrow();
  expect(
    await first(env.DB, 'SELECT state,counter FROM carrier_issuer_file_trials WHERE job_id=?', [
      identity.job,
    ]),
  ).toEqual({ state: 'blocked', counter: null });
  await expect(runIssuerTrial(ctx, identity, hold, plan)).rejects.toThrow();
});
