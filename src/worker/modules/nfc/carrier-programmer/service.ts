import { z } from 'zod';
import type { Clock } from '../../../platform/clock.ts';
import {
  credentialAad,
  decryptSecret,
  encryptSecret,
  type KekRing,
  rewrapSecret,
} from '../../../platform/crypto.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import { envelopeOf } from '../keyset-seal.ts';
import { newKeys } from '../program-keys.ts';
import { tagRef } from '../tag-ref.ts';
import {
  advance,
  begin,
  identify,
  initialCommands,
  type Profile,
  type Session,
} from './protocol.ts';
import * as repo from './repo.ts';

export interface Custody {
  inventory: D1Database;
  privateDb: D1Database;
  clock: Clock;
  ring: KekRing;
  referenceRoot: object;
  issuer: string;
  host: string;
  /** Only a private Test issuer can opt into the Test program namespace. */
  testStock?: true;
}

const ref = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const requestSchema = z.strictObject({
  job: ref,
  station: ref,
  operator: ref,
  lease: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.number().int().nonnegative(),
  operation: z.enum(['discover', 'start', 'continue', 'recover']),
  replies: z.array(z.string().regex(/^(?:[a-fA-F0-9]{2}){2,260}$/)).max(12),
});

const refused = () => new Error('Commissioning refused.');
const sessionLife = 60_000;
const aad = (id: string, kind: repo.Kind, revision: number) =>
  credentialAad(id, null, `carrier:${kind}:${revision}`);
const keysId = (job: repo.Job) => `${job.issuer_ref}:${job.keyset_ref}:${job.key_version}`;
const state = (job: repo.Job, uid: string, keys: Uint8Array[], host: string): Profile => ({
  host,
  uid,
  keys,
  slug: job.slug,
  version: job.key_version,
  resumed: job.attempts > 0,
});

async function loadKeys(ctx: Custody, job: repo.Job) {
  const intended = await repo.sealOf(ctx.privateDb, job.id, 'intended');
  if (intended) {
    const plain = await decryptSecret(
      ctx.ring,
      intended.envelope,
      aad(job.id, 'intended', intended.revision),
    );
    if (plain.length !== 80) throw refused();
    return Array.from({ length: 5 }, (_, index) => plain.slice(index * 16, index * 16 + 16));
  }
  if (job.attempts > 0) throw refused();
  const id = keysId(job);
  const meta = await repo.sealOf(ctx.privateDb, id, 'meta');
  if (!meta) throw refused();
  const material = await decryptSecret(ctx.ring, meta.envelope, aad(id, 'meta', meta.revision));
  if (material.length !== 16) throw refused();
  const keys = newKeys(material);
  const pending = await encryptSecret(
    ctx.ring,
    Uint8Array.from(keys.flatMap((key) => Array.from(key))),
    aad(job.id, 'intended', 0),
  );
  if (!(await repo.addSeal(ctx.privateDb, job.id, 'intended', 0, pending))) throw refused();
  return keys;
}

async function previousKeys(ctx: Custody, job: repo.Job) {
  const prior = await repo.priorJob(ctx.inventory, job);
  if (!prior) throw refused();
  const read = async (id: string, kind: repo.Kind, bytes: number) => {
    const row = await repo.sealOf(ctx.privateDb, id, kind);
    if (!row) throw refused();
    const data = await decryptSecret(ctx.ring, row.envelope, aad(id, kind, row.revision));
    if (data.length !== bytes) throw refused();
    return data;
  };
  const [admin, meta, file] = await Promise.all([
    read(prior.id, 'admin', 48),
    read(keysId(prior), 'meta', 16),
    read(prior.id, 'verifier', 16),
  ]);
  return {
    version: prior.key_version,
    keys: [admin.slice(0, 16), meta, file, admin.slice(16, 32), admin.slice(32)],
  };
}

const receiptSchema = z.strictObject({
  counter: z.number().int().min(1).max(0xffffff),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});

async function release(ctx: Custody, job: repo.Job) {
  const saved = await repo.sealOf(ctx.privateDb, job.id, 'receipt');
  if (!saved || (job.state !== 'commissioned' && saved.revision !== job.revision)) throw refused();
  const proof = await decryptSecret(
    ctx.ring,
    saved.envelope,
    aad(job.id, 'receipt', saved.revision),
  );
  const receipt = receiptSchema.parse(JSON.parse(new TextDecoder().decode(proof)));
  if (job.state === 'commissioned') {
    if (
      job.receipt_digest !== receipt.digest ||
      job.counter !== receipt.counter ||
      saved.revision + 1 !== job.revision
    )
      throw refused();
  } else if (
    !(await repo.commission(ctx.inventory, job, ctx.clock.now(), receipt.digest, receipt.counter))
  ) {
    throw refused();
  }
  return { state: 'commissioned' as const, receipt: receipt.digest };
}

async function finish(ctx: Custody, job: repo.Job, keys: Uint8Array[], counter: number) {
  const [k0, , k2, k3, k4] = keys;
  if (!k0 || !k2 || !k3 || !k4) throw refused();
  const digest = await sha256Hex(
    JSON.stringify([
      ...(job.test_stock ? ['test-stock'] : []),
      job.id,
      job.issuer_ref,
      job.lot_ref,
      job.station_ref,
      job.operator_ref,
      job.target_ref,
      job.keyset_ref,
      job.key_version,
      job.revision,
      counter,
    ]),
  );
  const [admin, verifier, receipt] = await Promise.all([
    encryptSecret(ctx.ring, Uint8Array.of(...k0, ...k3, ...k4), aad(job.id, 'admin', job.revision)),
    encryptSecret(ctx.ring, k2, aad(job.id, 'verifier', job.revision)),
    encryptSecret(
      ctx.ring,
      JSON.stringify({ digest, counter }),
      aad(job.id, 'receipt', job.revision),
    ),
  ]);
  if (!(await repo.promote(ctx.privateDb, job, admin, verifier, receipt))) throw refused();
  return release(ctx, job);
}

export async function exchange(ctx: Custody, input: unknown) {
  const request = requestSchema.parse(input);
  const job = await repo.activeJob(
    ctx.inventory,
    request.job,
    request.station,
    request.operator,
    await sha256Hex(request.lease),
    ctx.clock.now(),
  );
  if (
    !job ||
    job.test_stock !== (ctx.testStock ? 1 : 0) ||
    job.issuer_ref !== ctx.issuer ||
    !/^[a-zA-Z0-9_-]{1,64}$/.test(job.slug)
  )
    throw refused();
  if (request.operation === 'recover') return release(ctx, job);
  if (job.state === 'commissioned' || request.revision !== job.revision) throw refused();
  if (request.operation === 'discover') {
    if (request.replies.length) throw refused();
    return { state: 'discover' as const, revision: job.revision, apdus: initialCommands() };
  }
  const starting = request.operation === 'start';
  let uid: string;
  let session: Session | undefined;
  let resumed = job.attempts > 0;
  if (starting) {
    uid = identify(request.replies);
    if (
      (await tagRef(ctx.referenceRoot, ctx.issuer, ctx.testStock ? 'test' : 'live', uid)).ref !==
      job.target_ref
    )
      throw refused();
  } else {
    const saved = await repo.sealOf(ctx.privateDb, job.id, 'session');
    if (
      !saved ||
      saved.revision !== job.revision ||
      !saved.expires ||
      saved.expires <= ctx.clock.now()
    )
      throw refused();
    const plain = await decryptSecret(
      ctx.ring,
      saved.envelope,
      aad(job.id, 'session', job.revision),
    );
    const decoded = JSON.parse(new TextDecoder().decode(plain)) as {
      uid: string;
      session: Session;
      resumed: boolean;
    };
    uid = decoded.uid;
    session = decoded.session;
    resumed = decoded.resumed;
  }
  const keys = await loadKeys(ctx, job);
  const profile = state(job, uid, keys, ctx.host);
  profile.resumed = resumed;
  if (job.prior_job_id) profile.previous = await previousKeys(ctx, job);
  const next = session
    ? await advance(profile, session, request.replies)
    : await begin(profile, request.replies);
  if ('counter' in next) return finish(ctx, job, keys, next.counter);
  const expires = Math.min(job.expires_at, ctx.clock.now() + sessionLife);
  const sealed = await encryptSecret(
    ctx.ring,
    JSON.stringify({ uid, session: next.session, resumed }),
    aad(job.id, 'session', job.revision + 1),
  );
  if (!(await repo.reserve(ctx.inventory, job, ctx.clock.now(), starting))) throw refused();
  if (!(await repo.saveSession(ctx.privateDb, job, sealed, expires))) throw refused();
  return { state: next.session.step, revision: job.revision + 1, apdus: next.apdus };
}

export async function rotateCustody(ctx: Custody, retiring: number) {
  await repo.expiredSessions(ctx.privateDb, ctx.clock.now());
  const rows = await repo.olderSeals(ctx.privateDb, ctx.ring.current);
  for (const row of rows) {
    const next = await rewrapSecret(ctx.ring, envelopeOf(row), aad(row.id, row.kind, row.revision));
    await repo.replaceWrap(ctx.privateDb, row, next);
  }
  return (await repo.remaining(ctx.privateDb, retiring))?.count ?? 0;
}
