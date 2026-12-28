import { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { unitSignature, verifyUnitSignature } from '../../../shared/scan-unit-signature.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { requireAdministrator } from './record-keys.ts';
import type { Administrator } from './repo-record-trust.ts';
import * as repo from './repo-sun-authority.ts';

// This port is configured by the isolated Test verifier. It never accepts key material from reader requests.
export interface LocalVerifier {
  issuer: string;
  id: string;
  signingKey: CryptoKey;
  publicKey: CryptoKey;
  journal: D1Database;
  now(): number;
  verify(read: TagRead): Promise<{
    tagId: string;
    keysetId: string;
    keyVersion: number;
    counter: number;
  } | null>;
}

const denied = () => new ForbiddenError('Check the local verifier and its current authority.');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const counter = z.number().int().min(1).max(0xffffff);
const integer = z.number().int().nonnegative().safe();
const receipt = z.strictObject({
  sequence: integer.min(1).max(128),
  counter,
  observed_at: integer,
  operation_digest: digest,
});
const bundle = z.strictObject({
  id: z.string().min(1).max(64),
  generation: integer.min(1),
  frozenAt: integer,
  receipts: z.array(receipt).max(128),
  signature: z.string().regex(/^[a-f0-9]{128}$/),
});

async function point(v: LocalVerifier) {
  if (
    !v.id ||
    v.id.length > 64 ||
    v.signingKey.extractable ||
    v.signingKey.type !== 'private' ||
    v.signingKey.algorithm.name !== 'ECDSA' ||
    v.publicKey.algorithm.name !== 'ECDSA'
  )
    throw denied();
  const raw = await crypto.subtle.exportKey('raw', v.publicKey);
  if (!(raw instanceof ArrayBuffer) || raw.byteLength !== 65) throw denied();
  return toBase64Url(new Uint8Array(raw));
}

async function checkVerifier(v: LocalVerifier, a: repo.Authority) {
  if (
    a.org_id !== v.issuer ||
    a.mode !== 'test' ||
    a.verifier_id !== v.id ||
    a.verifier_point !== (await point(v))
  )
    throw denied();
}

export async function delegateSun(
  ctx: ServiceContext,
  admin: Administrator,
  verifier: LocalVerifier,
  tagId: string,
  expectedGeneration: number,
  expiresAt: number,
) {
  requireAdministrator(admin, verifier.issuer);
  const now = ctx.clock.now();
  const head = await repo.head(ctx.env.DB, admin.orgId, tagId);
  if (
    !head ||
    head.generation !== expectedGeneration ||
    !Number.isSafeInteger(expiresAt) ||
    expiresAt <= now ||
    expiresAt > now + 900000
  )
    throw denied();
  const a: repo.Authority = {
    ...head,
    id: ctx.ids.id(),
    org_id: admin.orgId,
    mode: 'test',
    created_at: now,
    expires_at: expiresAt,
    verifier_id: verifier.id,
    verifier_point: await point(verifier),
  };
  await repo.delegate(ctx, admin, a);
  // A lost installation reply leaves the central writer fenced. Only the original lease can be installed.
  await repo.install(verifier.journal, a);
  if (!(await repo.localHead(verifier.journal, a))) throw denied();
  return a;
}

export async function localTap(
  v: LocalVerifier,
  a: repo.Authority,
  read: TagRead,
  operation: string,
) {
  await checkVerifier(v, a);
  const now = v.now();
  const head = await repo.localHead(v.journal, a);
  if (
    !head ||
    head.frozen_at !== null ||
    now < a.created_at ||
    now >= a.expires_at ||
    !operation ||
    operation.length > 100 ||
    !read.uid ||
    read.uidRandom ||
    read.incomplete ||
    read.type !== 'type4' ||
    read.tech !== 'isodep' ||
    read.ndef?.type !== 'U'
  )
    throw denied();
  const proof = await v.verify(read);
  if (
    !proof ||
    proof.tagId !== a.tag_id ||
    proof.keysetId !== a.keyset_id ||
    proof.keyVersion !== a.key_version ||
    !counter.safeParse(proof.counter).success ||
    proof.counter <= head.counter
  )
    throw denied();
  const operation_digest = await sha256Hex(
    JSON.stringify(['PB-SUN-OP-1', a.org_id, a.tag_id, operation]),
  );
  try {
    await repo.append(v.journal, a, {
      sequence: head.sequence + 1,
      counter: proof.counter,
      observed_at: now,
      operation_digest,
    });
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') throw denied();
    throw error;
  }
  return { generation: a.generation, sequence: head.sequence + 1 };
}

function frame(a: repo.Authority, frozenAt: number, events: repo.Receipt[]) {
  return new TextEncoder().encode(
    JSON.stringify([
      'PB-LOCAL-SUN-RETURN-1',
      a.id,
      a.org_id,
      a.mode,
      a.tag_id,
      a.keyset_id,
      a.key_version,
      a.binding_id,
      a.assignment_generation,
      a.generation,
      a.verifier_id,
      a.verifier_point,
      a.start_ctr,
      a.created_at,
      a.expires_at,
      frozenAt,
      events.map((r) => [r.sequence, r.counter, r.observed_at, r.operation_digest]),
    ]),
  );
}

export async function freezeSun(
  ctx: ServiceContext,
  admin: Administrator,
  v: LocalVerifier,
  id: string,
) {
  requireAdministrator(admin, v.issuer);
  const a = await repo.current(ctx.env.DB, admin.orgId, id);
  if (!a || a.state === 'returned') throw denied();
  await checkVerifier(v, a);
  const now = v.now();
  if (now < a.created_at || now > ctx.clock.now()) throw denied();
  await repo.finish(v.journal, a, now);
  const head = await repo.localHead(v.journal, a);
  if (!head || head.frozen_at === null || head.frozen_at > ctx.clock.now()) throw denied();
  const events = await repo.journal(v.journal, a);
  if (events.length !== head.sequence || (events.at(-1)?.counter ?? a.start_ctr) !== head.counter)
    throw denied();
  if (a.state === 'delegated') await repo.freeze(ctx, admin, a, head.frozen_at);
  if (a.state === 'frozen' && head.frozen_at !== a.frozen_at) throw denied();
  const signature = await unitSignature(v.signingKey, frame(a, head.frozen_at, events));
  return { id, generation: a.generation, frozenAt: head.frozen_at, receipts: events, signature };
}

export async function returnSun(ctx: ServiceContext, admin: Administrator, input: unknown) {
  requireAdministrator(admin, admin.orgId);
  const parsed = bundle.safeParse(input);
  if (!parsed.success) throw denied();
  const proof = parsed.data;
  const a = await repo.current(ctx.env.DB, admin.orgId, proof.id);
  if (
    !a ||
    a.generation !== proof.generation ||
    a.frozen_at !== proof.frozenAt ||
    !(await verifyUnitSignature(
      a.verifier_point,
      frame(a, proof.frozenAt, proof.receipts),
      proof.signature,
    ))
  )
    throw denied();
  const digest = await sha256Hex(frame(a, proof.frozenAt, proof.receipts));
  if (a.state === 'returned') {
    if (a.return_digest !== digest) throw denied();
    return a.final_ctr;
  }
  if (a.state !== 'frozen' || proof.frozenAt > ctx.clock.now()) throw denied();
  let prior = a.start_ctr;
  let at = a.created_at;
  for (const [index, r] of proof.receipts.entries()) {
    if (
      r.sequence !== index + 1 ||
      r.counter <= prior ||
      r.observed_at < at ||
      r.observed_at > proof.frozenAt ||
      r.observed_at >= a.expires_at
    )
      throw denied();
    prior = r.counter;
    at = r.observed_at;
  }
  await repo.reconcile(ctx, admin, a, proof.receipts, digest);
  return prior;
}
