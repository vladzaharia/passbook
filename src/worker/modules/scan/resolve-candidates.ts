import type { PassJson } from '../../../passkit/types.ts';
import type { ScanCodeInput } from '../../../shared/contracts/scan-act.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import { loadKekRing } from '../../platform/crypto.ts';
import { type SqlValue, stmt } from '../../platform/db.ts';
import type { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { credentialRefKeysetInitializeStmt } from '../passes/repo-credential-keyset.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeRefs } from '../prints/codes.ts';
import { quadCapError, typedQuadRefs } from '../quad-codes/caps.ts';
import {
  type CredentialTombstoneSnapshot,
  captureCredentialTombstoneSnapshot,
  credentialInputValid,
  scanCredentialKeys,
  snapshotCredentialEnv,
} from './credential-input.ts';
import type { ScanActor } from './guard.ts';
import {
  credentialTombstonesClearStmt,
  validCredentialKeysetCommitment,
} from './repo-credential-tombstones.ts';
import {
  byBarcodeHashStmt,
  byIdStmt,
  byLookupHashStmt,
  byPrintHashStmt,
  byRollingRefsStmt,
  byScanCodeStmt,
  bySerialStmt,
  type Candidate,
  candidatesOf,
} from './repo-lookup.ts';
import { byQuadRefStmt } from './repo-lookup-quad.ts';
import { scanReadAuthority, scanReadFence } from './repo-read-authority.ts';
import { type CandidateMatchInput, candidateCapacityStmt } from './repo-resolve-candidates.ts';
import { rollingRowStmt } from './repo-rolling-marks.ts';
import { peekRollingQuad, type RollingQuadRead, rollingQuadStmt } from './rolling-quad-verify.ts';
import { type RollingParsed, rollingRefs } from './rolling-verify.ts';
import { cloneObservedScanActor } from './scanning-workspace-observation.ts';
import { walletIdentityMatches } from './wallet-snapshot.ts';

export interface TemplateRef {
  name: string;
  style: string;
}

/** A rolling code at the door: the sealed row is the last statement of the plan, verified after the batch. */
export interface RollingDoorRead {
  read: RollingParsed;
  rowIndex: number;
}

export interface CandidateReadPlan {
  now: number;
  stmts: D1PreparedStatement[];
  /** Conservative same-mode history counts, batched by the action caller when needed. */
  capacityStmt: D1PreparedStatement | null;
  /** The credential alternatives the reads match (a speculative read picks its pass by them). */
  matchInput: CandidateMatchInput | null;
  /** Where the tombstone clear sits among `stmts`: a keyset write or its placeholder may precede it. */
  clearIndex: number;
  rolling?: RollingDoorRead;
  /** A typed rolling QuadCode: its sealed rows are the last statement, verified after the batch. */
  rollingQuad?: RollingQuadRead;
  finish(results: readonly D1Result[]): Candidate[] | null;
}

/**
 * A claim guard proves the immediately preceding new claim; null makes a read-only plan; without one
 * (a resolve) the actor's read authority guards the keyset's first initialization.
 */
export async function planCandidateReads(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanCodeInput,
  refs: CredentialTombstoneSnapshot,
  initGuard?: ((now: number) => { sql: string; params: readonly SqlValue[] } | null) | null,
  keysetOnGrant = false,
): Promise<CandidateReadPlan> {
  input = { ...input };
  actor = cloneObservedScanActor(actor);
  ctx = { ...ctx, env: snapshotCredentialEnv(ctx.env) };
  const db = ctx.env.DB;
  if (!credentialInputValid(input, refs))
    return {
      now: ctx.clock.now(),
      stmts: [],
      capacityStmt: null,
      matchInput: null,
      clearIndex: 0,
      finish: () => null,
    };
  refs = captureCredentialTombstoneSnapshot(refs);
  const initialize = initGuard !== null;
  const stmts: D1PreparedStatement[] = [
    credentialTombstonesClearStmt(
      db,
      actor.orgId,
      actor.mode,
      refs.credentialTombstoneRefs,
      refs.credentialKeysetCommitment,
    ),
  ];
  const matchKinds: NonNullable<Candidate['matchedBy']>[] = [];
  let rollingRead: RollingParsed | null = null;
  let quadStmt: D1PreparedStatement | null = null;
  let quadLoc: Pick<RollingQuadRead, 'locator' | 'live' | 'refs'> | null = null;
  let capError: AppError | null = null;
  let capacityInput: CandidateMatchInput | null = null;
  if ('passId' in input) {
    stmts.push(byIdStmt(db, actor.orgId, input.passId));
    capacityInput = { passId: input.passId };
  } else {
    const { clean, scanCode, scanCodeDigest, barcodeHash, lookupHash } = await scanCredentialKeys(
      ctx.env,
      actor.orgId,
      actor.mode,
      input.code,
      true,
      refs,
    );
    if (clean) {
      const printRefs = await printCodeRefs(ctx.env, actor.orgId, actor.mode, clean);
      const quadRefs = await typedQuadRefs(ctx.env, actor.orgId, actor.mode, input);
      capacityInput = {
        scanCodeDigest,
        barcodeHash,
        lookupHash,
        serial: input.method === 'manual' ? clean : null,
        printRefs,
        quadRefs,
      };
      if (scanCode && scanCodeDigest) {
        stmts.push(byScanCodeStmt(db, actor.orgId, scanCodeDigest, actor.mode));
        matchKinds.push('scan_code');
      }
      stmts.push(byBarcodeHashStmt(db, actor.orgId, barcodeHash, actor.mode));
      stmts.push(byLookupHashStmt(db, actor.orgId, lookupHash, actor.mode));
      matchKinds.push('barcode', 'lookup');
      if (input.method === 'manual') {
        stmts.push(bySerialStmt(db, actor.orgId, clean, actor.mode));
        matchKinds.push('serial');
      }
      if (quadRefs.length > 0) {
        // Over the cap only the quad read is skipped: a number or code of the same shape still resolves.
        capError = await quadCapError(ctx, actor.orgId, actor.mode);
        if (!capError) {
          stmts.push(byQuadRefStmt(db, actor.orgId, actor.mode, quadRefs, ctx.clock.now()));
          matchKinds.push('quad');
        }
        const rollingQuad = capError ? null : await rollingQuadStmt(ctx, actor, input.code);
        if (rollingQuad) {
          // The sealed rows are read in the same batch and are no candidate: always the last statement.
          quadLoc = { locator: rollingQuad.locator, live: rollingQuad.live, refs };
          quadStmt = rollingQuad.stmt;
        }
      }
      if (printRefs.length > 0) {
        stmts.push(byPrintHashStmt(db, actor.orgId, printRefs, actor.mode));
        matchKinds.push('print');
        // A print of the other mode answers test_pass or live_pass, as a wallet code does.
        const otherMode = actor.mode === 'live' ? 'test' : 'live';
        const otherRefs = await printCodeRefs(ctx.env, actor.orgId, otherMode, clean);
        if (otherRefs.length > 0) {
          stmts.push(byPrintHashStmt(db, actor.orgId, otherRefs, otherMode));
          matchKinds.push('print');
        }
      }
      const rolled = classifyRollingRead(input.code);
      if (rolled.kind === 'rolling') {
        rollingRead = rolled;
        const refs = await rollingRefs(ctx.env, await loadKekRing(ctx.env), rolled.handle);
        stmts.push(byRollingRefsStmt(db, actor.orgId, actor.mode, refs));
        matchKinds.push('scan_code');
        // The sealed row is read in the same batch and is no candidate: it is always the last statement.
        stmts.push(rollingRowStmt(db, actor.orgId, actor.mode, refs, rolled.channel));
      }
    }
  }
  if (quadStmt) stmts.push(quadStmt);
  const now = ctx.clock.now();
  const guard =
    initGuard === undefined
      ? scanReadFence(scanReadAuthority(actor, { now }))
      : (initGuard?.(now) ?? null);
  if (initialize && !guard)
    return {
      now,
      stmts: [],
      capacityStmt: null,
      matchInput: null,
      clearIndex: 0,
      finish: () => null,
    };
  // On a grant, the keyset write is the grant's part: a placeholder keeps the result positions.
  if (guard && keysetOnGrant) stmts.unshift(stmt(db, 'SELECT 1 AS keyset_on_grant'));
  else if (guard)
    stmts.unshift(credentialRefKeysetInitializeStmt(db, refs.credentialKeysetCommitment, guard));
  const capacityStmt = candidateCapacityStmt(db, actor, capacityInput);
  const clearIndex = initialize ? 1 : 0;
  return {
    now,
    stmts,
    capacityStmt,
    matchInput: capacityInput,
    clearIndex,
    ...(rollingRead ? { rolling: { read: rollingRead, rowIndex: stmts.length - 1 } } : {}),
    ...(quadLoc ? { rollingQuad: { ...quadLoc, rowIndex: stmts.length - 1 } } : {}),
    finish(results) {
      if (!results[clearIndex]?.results?.length) return null;
      let otherMode: Candidate[] = [];
      const reads = results.slice(
        clearIndex + 1,
        rollingRead || quadLoc ? stmts.length - 1 : undefined,
      );
      for (const [i, result] of reads.entries()) {
        const matchedBy = matchKinds[i];
        const hit = candidatesOf(result);
        if (
          hit.some(
            (candidate) => candidate.credentialKeysetCommitment !== refs.credentialKeysetCommitment,
          )
        )
          return null;
        const current = hit.filter((candidate) => candidate.pass.mode === actor.mode);
        if (current.length)
          return current.map((candidate) => Object.assign(candidate, refs, { matchedBy }));
        if (!otherMode.length) otherMode = hit.map((c) => Object.assign(c, { matchedBy }));
      }
      const found = otherMode.map((candidate) => Object.assign(candidate, refs));
      // Nothing else matched while typed quads are closed: the read says so instead of a plain miss.
      if (capError && found.length === 0) throw capError;
      return found;
    },
  };
}
export async function findCandidates(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanCodeInput,
  refs: CredentialTombstoneSnapshot,
  /** Only resolve keeps a retired QuadCode row, to answer that the code was replaced. */
  keepReplaced = false,
): Promise<Candidate[] | null> {
  const plan = await planCandidateReads(ctx, actor, input, refs);
  const results = plan.stmts.length ? await ctx.env.DB.batch(plan.stmts) : null;
  const read = results ? plan.finish(results) : null;
  const found =
    read && plan.rollingQuad && results
      ? [...read, ...(await peekRollingQuad(ctx, actor, plan.rollingQuad, results))]
      : read;
  return keepReplaced || !found ? found : found.filter((candidate) => !candidate.quadRetired);
}

export const accepts = (actor: ScanActor, pass: Pass) =>
  actor.templateIds.length === 0
    ? (actor.principal === 'admin' && actor.scanner === null) ||
      actor.settings.acceptAllTemplates === true
    : actor.templateIds.includes(pass.templateId);

export { eventAcceptsPass, matchesEvent } from './admits.ts';

/** Only credentials observed without a pending transfer can authorize a scan. */
export function candidateCredentialSnapshotValid(candidate: Candidate): boolean {
  return (
    candidate.transferPending === false &&
    validCredentialKeysetCommitment(candidate.credentialKeysetCommitment) &&
    typeof candidate.pass.credentialGeneration === 'number' &&
    Number.isSafeInteger(candidate.pass.credentialGeneration) &&
    candidate.pass.credentialGeneration >= 1 &&
    typeof candidate.pass.lifecycleGeneration === 'number' &&
    Number.isSafeInteger(candidate.pass.lifecycleGeneration) &&
    candidate.pass.lifecycleGeneration >= 0 &&
    typeof candidate.pass.imageGeneration === 'number' &&
    Number.isSafeInteger(candidate.pass.imageGeneration) &&
    candidate.pass.imageGeneration >= 0
  );
}

/** Parse only the stored Wallet snapshot and bind it to the observed signing identity. */
export function candidateWallet(candidate: Candidate): PassJson | null {
  if (
    !candidate.passJsonSnapshot ||
    candidate.passJson !== candidate.passJsonSnapshot ||
    typeof candidate.walletVersion !== 'number' ||
    !Number.isSafeInteger(candidate.walletVersion) ||
    candidate.walletVersion < 1 ||
    candidate.walletVersion > candidate.pass.version ||
    !candidateCredentialSnapshotValid(candidate) ||
    (candidate.versionPersonalization !== null &&
      typeof candidate.versionPersonalization !== 'string') ||
    typeof candidate.identityRevision !== 'number' ||
    !Number.isSafeInteger(candidate.identityRevision) ||
    candidate.identityRevision < 1
  )
    return null;
  try {
    const parsed: unknown = JSON.parse(candidate.passJsonSnapshot);
    return walletIdentityMatches(candidate, parsed) ? (parsed as PassJson) : null;
  } catch {
    return null;
  }
}

export function candidateAudit(one: Candidate) {
  const pass = one.pass;
  return {
    auditPassId: pass.id,
    auditCandidate: one,
    connectionGeneration: one.connectionGeneration,
    auditPassSnapshot: {
      orgId: pass.orgId,
      mode: pass.mode,
      identityId: pass.identityId,
      serial: pass.serial,
      templateId: pass.templateId,
      templateVersion: pass.templateVersion,
      releaseId: pass.releaseId,
      version: pass.version,
      revision: pass.revision,
      credentialGeneration: pass.credentialGeneration,
      lifecycleGeneration: pass.lifecycleGeneration,
      imageGeneration: pass.imageGeneration,
      linkGeneration: pass.linkGeneration,
      status: pass.status,
      removedAt: pass.removedAt,
      deletedAt: pass.deletedAt,
      testDataQuarantined: pass.testDataQuarantined,
      connectionId: pass.connectionId,
      connectionGeneration: one.connectionGeneration,
      passPersonalizationSnapshot: one.passPersonalizationSnapshot,
      fieldSourcesSnapshot: one.fieldSourcesSnapshot,
      assetPhoto: one.assetPhoto,
      passJsonSnapshot: one.passJsonSnapshot,
      walletVersion: one.walletVersion,
      walletTemplateVersion: one.walletTemplateVersion,
      versionPersonalization: one.versionPersonalization,
      identityPassTypeIdentifier: one.identityPassTypeIdentifier,
      identityTeamIdentifier: one.identityTeamIdentifier,
      transferPending: one.transferPending,
      credentialKeysetCommitment: one.credentialKeysetCommitment,
      credentialTombstoneRefs: one.credentialTombstoneRefs,
      otherModeCredentialTombstoneRefs: one.otherModeCredentialTombstoneRefs,
      identityRevision: one.identityRevision,
      activeReleaseId: one.activeReleaseId,
      activeReleaseGeneration: one.activeReleaseGeneration,
      activeReleaseVersion: one.activeReleaseVersion,
      activeReleaseCandidateHash: one.activeReleaseCandidateHash,
      activeTemplateVersion: one.activeTemplateVersion,
      orgRevision: one.orgRevision,
      templateRevision: one.templateRevision,
    },
  };
}
