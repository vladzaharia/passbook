import {
  type SharedPresentation,
  SharedPresentationSchema,
} from '../../../shared/contracts/shared-sun-presentation.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { verifyingKeys } from '../nfc/keysets.ts';
import { keysetById } from '../nfc/repo-keysets.ts';
import { isSharedSunSlug } from '../nfc/repo-sun.ts';
import { verifySun } from '../nfc/sun.ts';
import { sunTapOf } from '../nfc/systems/sun.ts';
import { tagRef } from '../nfc/tag-ref.ts';
import type { ScanActor } from '../scan/actor.ts';
import { authenticateIntent } from '../scan/presentations.ts';
import { configEpochOf, credentialEpochOfActor } from '../scan/scan-epochs.ts';
import {
  issuedVerdict,
  registerVerdict,
  targetOf,
  type Verdict,
  verdictOf,
} from './repo-verdicts.ts';
import { authenticateReader, openReader, type ReaderAuthority } from './shared-reader.ts';

const refused = () => new ForbiddenError();

export interface IssuerVerifier {
  /** Worker-private issuer and reader binding, never selected from the sealed request. */
  issuerOrgId: string;
  authority: ReaderAuthority;
  /** A separate signer whose private key never leaves the verifier. */
  signingKey: CryptoKey;
}

export async function verifySharedTap(
  ctx: ServiceContext,
  actor: ScanActor,
  verifier: IssuerVerifier,
  input: SharedPresentation,
) {
  const parsed = SharedPresentationSchema.safeParse(input);
  if (!parsed.success) throw refused();
  const { intent, sealed } = parsed.data;
  const { authority } = verifier;
  const device = await authenticateIntent(ctx, actor, intent);
  if (device.actorDigest !== authority.actorDigest) throw refused();
  if (
    actor.mode !== 'test' ||
    actor.orgId === verifier.issuerOrgId ||
    actor.orgId !== authority.orgId ||
    actor.scanner?.id !== authority.scannerId ||
    actor.scanningSession?.id !== authority.sessionId ||
    credentialEpochOfActor(actor) + 1 !== authority.readerGeneration ||
    configEpochOf(actor) + 1 !== authority.writerGeneration
  )
    throw refused();
  await authenticateReader(authority, parsed.data);
  const [intentDigest, evidenceDigest] = await Promise.all([
    sha256Hex(JSON.stringify(intent)),
    sha256Hex(JSON.stringify(sealed)),
  ]);
  const existing = await verdictOf(ctx, actor, intent.idempotencyKey);
  if (existing) {
    if (
      intentDigest !== existing.intentDigest ||
      evidenceDigest !== existing.evidenceDigest ||
      authority.actorDigest !== existing.actorDigest
    )
      throw refused();
    return issuedVerdict(ctx, existing, verifier.signingKey);
  }
  if (intent.expiresAt <= ctx.clock.now()) throw refused();
  const capture = await openReader(authority, parsed.data);
  const tap = sunTapOf(
    { uid: capture.uid, tech: 'isodep', source: 'native', ndef: { type: 'U', value: capture.url } },
    ctx.env,
  );
  if (!tap || !isSharedSunSlug(tap.slug)) throw refused();
  const target = await targetOf(ctx, actor, verifier.issuerOrgId, tap.slug);
  if (!target) throw refused();
  const keyset = await keysetById(ctx.env.DB, target.keysetId);
  if (
    !keyset ||
    keyset.perTag ||
    keyset.pageKeying ||
    keyset.mode !== 'test' ||
    keyset.orgId !== verifier.issuerOrgId
  )
    throw refused();
  const keys = await verifyingKeys(ctx, keyset);
  try {
    const key = keys.find(
      (candidate) => candidate.active && candidate.version === target.keyVersion,
    );
    if (!key) throw refused();
    const proof = await verifySun(
      { metaKey: key.metaKey, fileKey: key.fileKey, diversified: key.diversified },
      tap.p,
      tap.m,
    );
    if (!proof.ok || proof.read.uid.toUpperCase() !== capture.uid.toUpperCase()) throw refused();
    const { ref } = await tagRef(ctx.env, verifier.issuerOrgId, 'test', proof.read.uid);
    if (ref !== target.targetDigest) throw refused();
    const now = ctx.clock.now();
    if (intent.expiresAt <= now) throw refused();
    const verdict: Verdict = {
      id: ctx.ids.id(),
      orgId: actor.orgId,
      mode: 'test',
      scannerId: authority.scannerId,
      sessionId: authority.sessionId,
      readerGeneration: authority.readerGeneration,
      writerGeneration: authority.writerGeneration,
      actorDigest: authority.actorDigest,
      operationKey: intent.idempotencyKey,
      actionId: intent.actionId,
      intentDigest,
      evidenceDigest,
      passId: target.passId,
      handleId: target.handleId,
      targetId: target.targetId,
      relationshipId: target.relationshipId,
      subjectId: target.subjectId,
      policyEpoch: target.policyEpoch,
      counter: proof.read.counter,
      createdAt: now,
      expiresAt: intent.expiresAt,
      state: 'reserved',
    };
    const saved = await registerVerdict(ctx, actor, verdict, verifier.signingKey);
    return issuedVerdict(ctx, saved, verifier.signingKey);
  } finally {
    for (const key of keys) {
      key.metaKey.fill(0);
      key.fileKey.fill(0);
    }
  }
}
