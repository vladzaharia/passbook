import type {
  SignedUnit,
  UnitAuthority,
  UnitClose,
  UnitRequest,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import { rosterKind } from '../../../shared/credential-tag-seal.ts';
import {
  unitCloseInput,
  unitEventInput,
  unitManifestInput,
  unitSignature,
  verifyUnitSignature,
} from '../../../shared/scan-unit-signature.ts';
import { recordFromBase64Url } from '../../../shared/tag-record.ts';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { envelopeOf } from '../nfc/keyset-seal.ts';
import type { ScanActor } from '../scan/actor.ts';
import { requireProfileScanner } from '../scan/profile-checks.ts';
import { scanEpochsOf } from '../scan/scan-epochs.ts';
import {
  closeAllocation,
  eligibleTicket,
  readAllocation,
  reserveAllocation,
  signedAllocation,
} from './repo-allocations.ts';
import { rosterKey } from './repo-roster.ts';

const invalid = () =>
  new ConflictError('Check the ticket and reader again.', 'UNIT_ALLOCATION_CHANGED');

function venue(actor: ScanActor) {
  const { scannerId, sessionId } = requireProfileScanner(actor);
  const epochs = scanEpochsOf(actor);
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    actor.role !== 'manager' ||
    !actor.staff ||
    !actor.event?.unitAdmission ||
    actor.events ||
    !epochs?.scanner ||
    !epochs.session ||
    !epochs.staff ||
    epochs.staff.id !== actor.staff.id ||
    actor.settings.direction === 'out'
  )
    throw new ForbiddenError();
  return {
    scannerId,
    sessionId,
    staffId: actor.staff.id,
    staffGeneration: epochs.staff.auth,
    scopeId: actor.event.id,
    scannerGeneration: epochs.scanner.credential,
    configGeneration: epochs.scanner.config,
    sessionGeneration: epochs.session.config,
  };
}

export async function unitAuthority(
  ctx: ServiceContext,
  actor: ScanActor,
): Promise<UnitAuthority | undefined> {
  if (
    actor.mode !== 'test' ||
    actor.principal !== 'scanner' ||
    actor.role !== 'manager' ||
    !actor.staff ||
    !actor.event?.unitAdmission ||
    actor.terminal ||
    actor.apiKeyId ||
    actor.invalidScannerScope ||
    actor.scanningSession?.status !== 'active' ||
    !actor.scanner ||
    actor.scanner.deviceRole !== 'scan' ||
    actor.events ||
    actor.settings.direction === 'out' ||
    !scanEpochsOf(actor)?.staff
  )
    return undefined;
  const signer = await rosterKey(ctx.env.DB, actor.orgId, 'roster', ctx.clock.now());
  const eventGeneration = scanEpochsOf(actor)?.events[actor.event.id];
  if (!signer || !eventGeneration) return undefined;
  return {
    ...venue(actor),
    mode: 'test',
    orgId: actor.orgId,
    eventGeneration,
    issuerKey: signer.public_key,
  };
}

export async function issueUnit(ctx: ServiceContext, actor: ScanActor, input: UnitRequest) {
  const lane = venue(actor);
  const now = ctx.clock.now();
  const existing = await readAllocation(ctx.env.DB, actor, { operationKey: input.idempotencyKey });
  if (existing) {
    const signed = signedAllocation(existing);
    if (
      existing.state !== 'active' ||
      existing.ticket_id !== input.ticketId ||
      signed.manifest.expiresAt !== input.expiresAt ||
      signed.manifest.readerKey !== input.readerKey ||
      signed.manifest.staffId !== lane.staffId ||
      signed.manifest.staffGeneration !== lane.staffGeneration ||
      signed.manifest.scannerGeneration !== lane.scannerGeneration ||
      signed.manifest.configGeneration !== lane.configGeneration ||
      signed.manifest.sessionGeneration !== lane.sessionGeneration ||
      signed.manifest.eventGeneration !== scanEpochsOf(actor)?.events[lane.scopeId]
    )
      throw invalid();
    return signed;
  }
  const [ticket, signer] = await Promise.all([
    eligibleTicket(ctx.env.DB, actor, input.ticketId),
    rosterKey(ctx.env.DB, actor.orgId, 'roster', now),
  ]);
  if (
    !ticket ||
    !signer ||
    !actor.templateIds.includes(ticket.templateId) ||
    !/^[0-9a-f]{64}$/.test(ticket.scanCodeDigest) ||
    input.expiresAt <= now ||
    input.expiresAt > Math.min(ticket.closesAt, signer.valid_until, now + 900000) ||
    input.readerKey === signer.public_key
  )
    throw invalid();
  try {
    await crypto.subtle.importKey(
      'raw',
      recordFromBase64Url(input.readerKey) as BufferSource,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    throw invalid();
  }
  const id = ctx.ids.id();
  const policyDigest = await sha256Hex(
    JSON.stringify([
      'PB-UNIT-POLICY-1',
      actor.orgId,
      lane.scopeId,
      ticket.ticketId,
      ticket.ticketRevision,
      ticket.templateId,
      ticket.templateVersion,
      ticket.generation,
      ticket.ownerGeneration,
      ticket.credentialGeneration,
      ticket.lifecycleGeneration,
      ticket.eventGeneration,
      lane,
      signer.id,
    ]),
  );
  const manifest: SignedUnit['manifest'] = {
    id,
    orgId: actor.orgId,
    mode: 'test',
    ...lane,
    eventGeneration: ticket.eventGeneration,
    generation: ticket.generation,
    policyDigest,
    readerKey: input.readerKey,
    issuerKey: signer.public_key,
    unitDigest: await sha256Hex(JSON.stringify(['PB-UNIT-CODE-1', id, ticket.scanCodeDigest])),
    issuedAt: now,
    expiresAt: input.expiresAt,
    action: 'check_in',
    quantity: 1,
    source: 'camera',
  };
  const raw = await decryptSecretText(
    await loadKekRing(ctx.env),
    envelopeOf(signer),
    credentialAad(signer.id, actor.orgId, rosterKind(signer.kid)),
  );
  const key = await crypto.subtle.importKey(
    'jwk',
    JSON.parse(raw),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const lease = { manifest, signature: await unitSignature(key, unitManifestInput(manifest)) };
  await reserveAllocation(ctx, actor, ticket, input.idempotencyKey, signer.id, lease);
  return lease;
}

export async function settleUnit(ctx: ServiceContext, actor: ScanActor, close: UnitClose) {
  const lane = venue(actor);
  const row = await readAllocation(ctx.env.DB, actor, { id: close.allocationId });
  if (!row) throw invalid();
  const digest = await sha256Hex(JSON.stringify(close));
  if (row.state === 'closed') {
    if (digest !== row.close_digest) throw invalid();
    return { id: row.id, spent: row.spent === 1, replay: true };
  }
  const { manifest: m, signature } = signedAllocation(row);
  if (
    m.id !== close.allocationId ||
    m.generation !== close.generation ||
    m.staffId !== lane.staffId ||
    m.staffGeneration !== lane.staffGeneration ||
    m.scannerGeneration !== lane.scannerGeneration ||
    m.configGeneration !== lane.configGeneration ||
    m.sessionGeneration !== lane.sessionGeneration ||
    m.scannerId !== lane.scannerId ||
    m.sessionId !== lane.sessionId ||
    m.scopeId !== lane.scopeId ||
    m.eventGeneration !== scanEpochsOf(actor)?.events[m.scopeId] ||
    close.frozenAt < m.issuedAt ||
    close.frozenAt > ctx.clock.now() ||
    !(await verifyUnitSignature(m.issuerKey, unitManifestInput(m), signature)) ||
    !(await verifyUnitSignature(m.readerKey, unitCloseInput(close), close.signature))
  )
    throw invalid();
  const r = close.receipt;
  if (
    close.sequence !== Number(!!r) ||
    (r &&
      (r.allocationId !== m.id ||
        r.generation !== m.generation ||
        r.sequence !== 1 ||
        r.unitDigest !== m.unitDigest ||
        r.at < m.issuedAt ||
        r.at >= m.expiresAt ||
        r.at > close.frozenAt ||
        !(await verifyUnitSignature(m.readerKey, unitEventInput(r), r.signature))))
  )
    throw invalid();
  await closeAllocation(ctx, actor, row, close, digest);
  return { id: row.id, spent: !!r, replay: false };
}
