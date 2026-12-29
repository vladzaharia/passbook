import { z } from 'zod';
import { IdSchema } from '../../../shared/contracts/common.ts';
import { SharedPresentationSchema } from '../../../shared/contracts/shared-sun-presentation.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { first } from '../../platform/db.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { verifyingKeys } from '../nfc/keysets.ts';
import { keysetById } from '../nfc/repo-keysets.ts';
import { verifySun } from '../nfc/sun.ts';
import { sunTapOf } from '../nfc/systems/sun.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import { personalSessionGuard } from '../people/repo-access.ts';
import * as repo from './repo-shared-claim.ts';
import { authenticateReader, openReader, type ReaderAuthority } from './shared-reader.ts';

const denied = () => new ForbiddenError('Check the current card handover.');
const claimSchema = z.strictObject({
  holderId: IdSchema,
  sessionHash: z.string().min(1).max(128),
  passId: IdSchema,
  handoffDigest: z.string().regex(/^[a-f0-9]{64}$/),
  proof: SharedPresentationSchema,
});

export interface ClaimVerifier {
  /** Only an isolated Test verifier can hold this configuration. */
  admin: SessionAuth;
  holder: SessionAuth;
  issuerOrgId: string;
  authority: ReaderAuthority;
}

function authorized(v: ClaimVerifier) {
  if (
    !v.admin.roles.includes('admin') ||
    v.admin.userId === v.holder.userId ||
    v.authority.mode !== 'test' ||
    v.authority.orgId !== v.issuerOrgId ||
    v.authority.sessionId !== v.holder.sessionId
  )
    throw denied();
}

/** A fresh personal account and an independent issuer handover precede reader capture. */
export async function prepareSharedClaim(
  ctx: ServiceContext,
  v: ClaimVerifier,
  mediaId: string,
  relationshipId: string,
) {
  authorized(v);
  const target = await repo.claimTarget(ctx.env.DB, mediaId, relationshipId, v.holder.userId);
  if (
    !target ||
    target.issuer_org_id !== v.issuerOrgId ||
    v.authority.actorDigest !==
      (await sha256Hex(
        JSON.stringify(['handover', v.holder.userId, v.holder.sessionId, target.pass_id]),
      ))
  )
    throw denied();
  const id = ctx.ids.id();
  const handoff = ctx.ids.token(32);
  const expiresAt = ctx.clock.now() + 300000;
  await repo.prepareClaim(
    ctx,
    v.admin,
    v.holder,
    mediaId,
    target,
    id,
    await sha256Hex(handoff),
    v.authority.readerId,
    v.authority.readerGeneration,
    expiresAt,
  );
  return {
    handoff,
    intent: { idempotencyKey: id, actionId: 'handover', signature: handoff, expiresAt },
  };
}

async function counter(
  ctx: ServiceContext,
  claim: repo.Claim,
  authority: ReaderAuthority,
  proof: z.infer<typeof SharedPresentationSchema>,
) {
  const capture = await openReader(authority, proof);
  const tap = sunTapOf(
    { source: 'native', tech: 'isodep', uid: capture.uid, ndef: { type: 'U', value: capture.url } },
    ctx.env,
  );
  const keyset = await keysetById(ctx.env.DB, claim.keyset_id);
  if (
    !tap ||
    tap.slug !== claim.slug ||
    !keyset ||
    keyset.mode !== 'test' ||
    keyset.orgId !== claim.issuer_org_id ||
    keyset.perTag ||
    keyset.pageKeying ||
    keyset.disabledAt !== null
  )
    throw denied();
  const keys = await verifyingKeys(ctx, keyset);
  try {
    const key = keys.find((item) => item.active && item.version === claim.key_version);
    if (!key) throw denied();
    const result = await verifySun(
      { metaKey: key.metaKey, fileKey: key.fileKey, diversified: key.diversified },
      tap.p,
      tap.m,
    );
    if (!result.ok || result.read.uid.toUpperCase() !== capture.uid.toUpperCase()) throw denied();
    if ((await tagRef(ctx.env, claim.issuer_org_id, 'test', result.read.uid)).ref !== claim.tag_ref)
      throw denied();
    return result.read.counter;
  } finally {
    for (const key of keys) {
      key.metaKey.fill(0);
      key.fileKey.fill(0);
    }
  }
}

/** The only retry is an exact receipt, checked before freshness. No tenant receives a UID, SUN or key. */
export async function claimSharedRpc(ctx: ServiceContext, v: ClaimVerifier, input: unknown) {
  authorized(v);
  const parsed = claimSchema.safeParse(input);
  if (!parsed.success) throw denied();
  const { holderId, sessionHash, passId, handoffDigest, proof } = parsed.data;
  if (holderId !== v.holder.userId || sessionHash !== v.holder.sessionId) throw denied();
  const guard = personalSessionGuard(v.holder, ctx.clock.now(), true);
  if (!(await first(ctx.env.DB, `SELECT 1 WHERE ${guard.sql}`, guard.params))) throw denied();
  const claim = await repo.storedClaim(ctx.env.DB, handoffDigest, holderId, sessionHash, passId);
  if (
    !claim ||
    claim.issuer_id !== v.admin.userId ||
    claim.issuer_org_id !== v.issuerOrgId ||
    claim.reader_id !== v.authority.readerId ||
    claim.reader_generation !== v.authority.readerGeneration ||
    claim.id !== proof.intent.idempotencyKey ||
    proof.intent.actionId !== 'handover' ||
    proof.intent.expiresAt !== claim.expires_at ||
    (await sha256Hex(proof.intent.signature)) !== handoffDigest
  )
    throw denied();
  await authenticateReader(v.authority, proof);
  const digest = await sha256Hex(JSON.stringify(proof));
  if (claim.state !== 'pending' && claim.evidence_digest !== digest) throw denied();
  if (claim.state === 'activated') return repo.completed(ctx, claim);
  if (claim.expires_at <= ctx.clock.now()) throw denied();
  if (claim.state === 'pending') {
    const value = await counter(ctx, claim, v.authority, proof);
    await repo.prove(ctx, v.admin, v.holder, claim, value, digest);
  }
  if (claim.expires_at <= ctx.clock.now()) throw denied();
  return repo.activate(ctx, v.admin, v.holder, claim, digest);
}
