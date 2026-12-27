import type {
  CredentialOfflineScope,
  RecordSnapshot,
} from '../../../shared/contracts/credential-offline.ts';
import { RecordTrustProposalSchema } from '../../../shared/contracts/credential-offline.ts';
import type { TagRecordRef } from '../../../shared/contracts/tag-records.ts';
import { trustedKey } from '../../../shared/credential-offline.ts';
import { type RecordSubject, subjectsDigest } from '../../../shared/credential-offline-subjects.ts';
import { scanOf } from '../../../shared/scan-defaults.ts';
import {
  ALG_P256,
  bytesToHex,
  encodeRecordBody,
  hexToBytes,
  issuedFromMs,
  recordExpiresMs,
  recordToBase64Url,
} from '../../../shared/tag-record.ts';
import {
  LINK_RECORD_BYTES,
  type RecordLayout,
  recordFits,
} from '../../../shared/tag-record-fit.ts';
import { newRecordHandle } from '../../../shared/tag-record-issue.ts';
import {
  canonicalRecordUid,
  type RecordContext,
  recordId,
  recordSignedInput,
  TAG_TECH,
  verifyTagRecord,
} from '../../../shared/tag-record-sign.ts';
import { fromBase64Url, sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { changed, invalid, requireAdministrator } from '../credential-offline/record-keys.ts';
import type { Administrator } from '../credential-offline/repo-record-trust.ts';
import { resolveTemplate } from '../passes/builder.ts';
import { approvedPolicy } from './record-catalog.ts';
import * as repo from './repo-record-reservations.ts';
import type { JobRow } from './repo-tag-jobs.ts';
import { tagRef } from './tag-ref.ts';

/** Internal issuer port. The only private key is held by the caller's restricted custody service. */
export interface RecordSigner {
  sign(input: {
    signerRef: string;
    jobId: string;
    step: number;
    digest: string;
    input: Uint8Array;
  }): Promise<Uint8Array>;
}

export interface RecordRequest {
  scope: CredentialOfflineScope;
  subjects: readonly RecordSubject[];
  bindingId: string;
  jobId: string;
  step: number;
  uid: string;
  layout: RecordLayout;
  kid: number;
}

function terms(snapshot: RecordSnapshot, subject: RecordSubject, now: number) {
  let ttlHours = 0;
  let purpose: string | undefined;
  let rosterRequired: boolean | undefined;
  let exposure: repo.Scope['exposure'] = null;
  for (const unit of subject.units) {
    const catalog = snapshot.catalogs.find((c) => c.catalog.version === unit.catalog)?.catalog;
    const product = catalog?.products.find((p) => p.product === unit.product);
    if (
      !product ||
      (rosterRequired !== undefined && rosterRequired !== product.rosterRequired) ||
      product.validFrom > now ||
      (purpose && purpose !== product.purpose)
    )
      throw invalid();
    purpose = product.purpose;
    rosterRequired = product.rosterRequired;
    if (!rosterRequired) {
      if (
        !product.exposureCap ||
        snapshot.catalogs.some((c) => c.catalog.products.some((p) => p.rosterRequired)) ||
        subject.units.length !== 1 ||
        snapshot.scope.profile !== 'basic' ||
        product.purpose !== 'admission' ||
        product.action !== 'check-in' ||
        product.minimumProof !== 'record' ||
        product.risk !== 'repeatable'
      )
        throw invalid();
      exposure = { catalog: unit.catalog, product: unit.product, cap: product.exposureCap };
    }
    ttlHours = Math.max(ttlHours, unit.startHours + unit.durationHours);
  }
  if (ttlHours > 8) throw invalid();
  const issued = issuedFromMs(now);
  const expiresAt = recordExpiresMs({ issued, ttlHours });
  for (const unit of subject.units) {
    const catalog = snapshot.catalogs.find((c) => c.catalog.version === unit.catalog)?.catalog;
    const product = catalog?.products.find((p) => p.product === unit.product);
    if (!product || product.validUntil < expiresAt) throw invalid();
  }
  return { issued, ttlHours, expiresAt, exposure };
}

async function prepare(
  ctx: ServiceContext,
  admin: Administrator,
  req: RecordRequest,
  job?: JobRow,
) {
  requireAdministrator(admin, req.scope.orgId);
  const now = ctx.clock.now();
  if (
    !req.jobId ||
    req.jobId.length > 64 ||
    !Number.isInteger(req.step) ||
    req.step < 1 ||
    req.step > 65535
  )
    throw invalid();
  const { row, head, snapshot } = await approvedPolicy(ctx, req.scope);
  const subject = req.subjects.find((s) => s.bindingId === req.bindingId);
  const target = await repo.target(ctx.env.DB, admin.orgId, req.bindingId);
  if (
    !subject ||
    !target ||
    target.profile !== req.scope.profile ||
    snapshot.subjectsDigest !== (await subjectsDigest(req.scope, req.subjects))
  )
    throw changed();
  if (job) {
    if (
      job.id !== req.jobId ||
      job.passId !== target.pass_id ||
      (job.tagId && job.tagId !== target.tag_id)
    )
      throw changed();
    for (const unit of subject.units) {
      const catalog = snapshot.catalogs.find((c) => c.catalog.version === unit.catalog)?.catalog;
      const product = catalog?.products.find((p) => p.product === unit.product);
      if (
        !product ||
        product.resource !== target.template_id ||
        product.minimumProof !== 'record' ||
        product.purpose !== 'admission' ||
        product.action !== 'check-in' ||
        product.risk !== 'repeatable'
      )
        throw invalid();
    }
  }
  const sun = req.scope.profile === 'sun';
  if (
    sun !== (req.layout.chip === 'ntag424') ||
    (!sun && req.layout.linkBytes !== LINK_RECORD_BYTES) ||
    !recordFits(req.layout, subject.units.length)
  )
    throw invalid();
  const uid = canonicalRecordUid(req.uid);
  if ((await tagRef(ctx.env, admin.orgId, 'test', uid)).ref !== target.tag_ref) throw changed();
  const context: RecordContext = {
    orgId: admin.orgId,
    mode: 'test',
    uid,
    tech: sun ? TAG_TECH.ntag424 : TAG_TECH.type2,
  };
  const key = trustedKey(snapshot, 'record', req.kid, now);
  const signer = RecordTrustProposalSchema.parse(JSON.parse(row.proposal)).keys.find(
    (k) => k.purpose === 'record' && k.kid === req.kid,
  );
  if (!key || !signer) throw invalid();
  const { issued, ttlHours, expiresAt, exposure } = terms(snapshot, subject, now);
  if (exposure) {
    const resource = snapshot.catalogs
      .find((c) => c.catalog.version === exposure.catalog)
      ?.catalog.products.find((p) => p.product === exposure.product)?.resource;
    if (!resource) throw invalid();
    const pending = await repo.standaloneTarget(
      ctx.env.DB,
      admin.orgId,
      req.jobId,
      admin.userId,
      target.pass_id,
      resource,
    );
    if (!pending) throw invalid();
    const { manifest } = await resolveTemplate(
      ctx,
      admin.orgId,
      pending.template_id,
      pending.template_version,
    );
    const scan = scanOf(manifest);
    if (
      scan.access ||
      scan.profileChecks?.some((pin) => pin.required) ||
      scan.actions.length !== 1 ||
      scan.actions[0]?.kind !== 'check_in' ||
      scan.actions[0].repeat !== 'daily'
    )
      throw invalid();
  }
  if (key.validUntil < expiresAt || (target.ready_until !== null && target.ready_until < expiresAt))
    throw invalid();
  const digest = await sha256Hex(
    JSON.stringify([
      'PBTR-ISSUE-1',
      head.id,
      req.jobId,
      req.step,
      admin.userId,
      subject.bindingId,
      target.tag_ref,
      req.kid,
      req.layout,
    ]),
  );
  const scope = { subject, target, trust: row, catalog: head, exposure, ...(job ? { job } : {}) };
  return { scope, snapshot, context, signer, key, issued, ttlHours, expiresAt, digest };
}

type Prepared = Awaited<ReturnType<typeof prepare>>;

async function verified(
  prepared: Prepared,
  row: repo.Reservation,
  signature: Uint8Array,
  now: number,
) {
  const bytes = new Uint8Array([...hexToBytes(row.body), ...signature]);
  const result = await verifyTagRecord({
    ...prepared.context,
    bytes,
    nowMs: now,
    keys: (kid) =>
      kid === prepared.key.kid
        ? { alg: ALG_P256, key: fromBase64Url(prepared.key.publicKey) }
        : null,
    recognizes: (catalog, product) =>
      prepared.snapshot.catalogs.some(
        (c) =>
          c.catalog.version === catalog && c.catalog.products.some((p) => p.product === product),
      ),
  });
  if (
    !result.ok ||
    result.id !== row.id ||
    prepared.snapshot.expiresAt <= now ||
    prepared.snapshot.denials.some((d) => d.subjectDigest === row.id)
  )
    throw changed();
  return { id: row.id, bytes: recordToBase64Url(bytes) };
}

export async function issueRecord(
  ctx: ServiceContext,
  admin: Administrator,
  req: RecordRequest,
  custody: RecordSigner,
  job?: JobRow,
): Promise<TagRecordRef> {
  const p = await prepare(ctx, admin, req, job);
  const existing = await repo.byStep(ctx.env.DB, admin.orgId, req.jobId, req.step);
  if (existing) {
    if (existing.request_digest !== p.digest || existing.state !== 'signed' || !existing.signature)
      throw changed();
    await repo.recheck(ctx, admin, p.scope, existing);
    return verified(p, existing, hexToBytes(existing.signature), ctx.clock.now());
  }
  const prior = await repo.prior(ctx.env.DB, admin.orgId, req.bindingId);
  const serial = (prior?.serial ?? 0) + 1;
  if (serial > 65535 || (prior && prior.expires_at > ctx.clock.now())) throw changed();
  if (
    req.scope.profile === 'basic' &&
    prior &&
    !(await repo.previouslyActivated(ctx.env.DB, admin.orgId, prior.id))
  )
    throw changed();
  const handle = prior?.handle ?? newRecordHandle();
  const body = encodeRecordBody({
    alg: ALG_P256,
    kid: req.kid,
    issued: p.issued,
    ttlHours: p.ttlHours,
    handle,
    serial,
    entries: p.scope.subject.units,
  });
  const row: repo.Reservation = {
    id: await recordId(p.context, body),
    binding_id: req.bindingId,
    job_id: req.jobId,
    step: req.step,
    actor: admin.userId,
    catalog_id: p.scope.catalog.id,
    handle,
    serial,
    request_digest: p.digest,
    body: bytesToHex(body),
    issued_at: ctx.clock.now(),
    expires_at: p.expiresAt,
    state: 'reserved',
    signature: null,
  };
  await repo.reserve(ctx, admin, p.scope, row);
  try {
    const signature = await custody.sign({
      signerRef: p.signer.signerRef,
      jobId: req.jobId,
      step: req.step,
      digest: row.id,
      input: recordSignedInput(p.context, body),
    });
    const result = await verified(p, row, signature, ctx.clock.now());
    await repo.store(ctx, admin, p.scope, row, bytesToHex(signature));
    return result;
  } catch (error) {
    // A stale grant leaves a charged reservation. It can never be retried as a new signature.
    await repo.revoke(ctx, admin, row.id);
    throw error;
  }
}
