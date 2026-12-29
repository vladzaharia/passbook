import type { z } from 'zod';
import type {
  ScanActRequestSchema,
  ScanCodeInput,
  ScanInput,
} from '../../../shared/contracts/scan-act.ts';
import type { Grant } from '../../platform/authority.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { IdentifyOrigin } from './act-origin.ts';
import { scopeSessionId } from './actor.ts';
import { barcodeHashOfCode, cleanCode } from './codes.ts';
import type { ScanActor } from './guard.ts';
import { failPendingActionClaimStmt } from './repo-act-claim.ts';
import type { Candidate } from './repo-lookup.ts';
import { type Claim, pristineClaimFence, type ScanVia } from './repo-scans.ts';

type ActBody = z.infer<typeof ScanActRequestSchema>;
type PartyWrite = (g: Grant, scanId: string, won: GrantCond[]) => void;

/** `approval` is the PIN form; `redeem` is the id of an approved help request (`approvalOf` splits the two). */
export type ActRequest = Omit<ActBody, 'input' | 'approval'> & {
  input: ScanCodeInput;
  approval?: Extract<NonNullable<ActBody['approval']>, { pin: string }> | undefined;
  redeem?: string | undefined;
  /** The id of a granted in-person override (BL6): spent in the action's own batch. */
  override?: string | undefined;
  /** The staff id Approve as names (`never` mode, Desk-level acts). */
  approveAs?: string | undefined;
  /** Internal result of validating a continuation. Never accepted from the client. */
  presentation?: string | undefined;
  profileAdmission?: import('./profile-admission.ts').ProfileAdmission | undefined;
  /** Set by a kiosk path only; the request body cannot carry it. */
  via?: ScanVia | undefined;
  kioskDesk?: import('../kiosk/profile-desk-types.ts').KioskDeskOpen & { caseId: string };
  /** Admission request checked against the actual presentation, with its own single-use approval. */
  partyApproval?: string | undefined;
  /** The approved member's check-in. The request hash still binds the wire action and approval. */
  partyAction?: { passId: string; scopeId: string; actionId: string } | undefined;
  /** Each guest's current policy must still hold in the sponsor's admission grant. */
  partyGuests?: ((now: number) => import('../../platform/authority-checks.ts').Check[]) | undefined;
  /** Bind guest expiry checks and ledger timestamps to the same instant as the gate decision. */
  partyGrant?: ((at: number) => { gateConds: GrantCond[]; afterWin: PartyWrite }) | undefined;
  /** Server-side only: rows that commit with the check-in's own batch, only while the scan won. */
  onWin?: ((g: Grant, scanId: string, won: GrantCond[]) => void) | undefined;
  /** Server-side only: read conditions the gate write also waits for (a grant a rival can spend first). */
  gateConds?: GrantCond[] | undefined;
  /** Server-side only: unguarded tables `onWin` writes through grant parts. */
  onWinTables?: readonly string[] | undefined;
  /** Server-side only: the identify this act is bound to, once checked (`boundOrigin`). */
  identified?: IdentifyOrigin | null | undefined;
  /** The chosen host of a walk-in (K6b); rides the ledger row into `pass.scanned`. */
  hostId?: string | undefined;
  /** Set by the offline batch only: nothing could check the read when it was made. Not part of the request hash. */
  unverified?: boolean | undefined;
  /** Server-side only: the code as read when a practice print alias swapped it, so a retry hashes the same and replays. */
  hashCode?: string | undefined;
  /** Set by the override path only: a personal PIN was used. */
  pinKind?: 'staff' | 'personal' | undefined;
};
/** As sent: a tag read becomes an `ActRequest` once it has chosen its pass. */
export type ActRequestInput = Omit<ActRequest, 'input'> & { input: ScanInput | ScanCodeInput };

/**
 * The body of a request, by what it asks for: the pass id or the hash of the code (never the code
 * in clear), the action, amount, value, direction, override, confirmation, group, who approved
 * and the admin's scope (SA 7.2).
 */
export async function requestHashOf(req: ActRequestInput, tagRef?: string): Promise<string> {
  const input = req.input;
  // Bind an explicit choice to this request, including the proof of the offered tickets.
  const ticketProof = 'ticketProof' in input ? input.ticketProof : undefined;
  const target =
    'tag' in input
      ? `tag:${tagRef ?? ''}`
      : 'passId' in input
        ? input.passId
        : await barcodeHashOfCode(cleanCode(req.hashCode ?? input.code));
  if ('tag' in input && !tagRef) throw new Error('A tag read hashes by its keyed ref.');
  return sha256Hex(
    JSON.stringify([
      target,
      req.actionId,
      req.amount ?? null,
      req.value ?? null,
      req.direction ?? null,
      req.overrideOf ?? null,
      req.confirmed ?? null,
      req.group ?? null,
      req.approval?.staffId ?? null,
      req.scope ?? null,
      ...('tag' in input && (input.passId || ticketProof)
        ? ['selected', input.passId ?? null, ticketProof ?? null]
        : []),
      // Only when given, so a request without one hashes as it always did.
      ...(req.expectedVersion === undefined ? [] : [req.expectedVersion]),
      ...(req.origin ? ['identify', req.origin.identifyId] : []),
      ...(req.approval?.alone ? ['alone'] : []),
      ...(req.presentation ? ['presentation', req.presentation] : []),
      ...(req.partyApproval ? ['party', req.partyApproval, input.method] : []),
      ...(req.continuation ? ['profile', req.continuation] : []),
      ...(req.kioskDesk ? ['kiosk_desk', req.kioskDesk.caseId] : []),
      ...(req.approveAs ? ['as', req.approveAs] : []),
    ]),
  );
}

export function claimOf(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ActRequest,
  scanId: string,
  requestHash: string,
): Claim {
  return {
    id: scanId,
    orgId: actor.orgId,
    mode: actor.mode,
    scannerId: actor.scanner?.id ?? null,
    eventId: actor.event?.id ?? null,
    actorType: actor.actor.type,
    actorId: actor.actor.id,
    actorKey: actor.actorKey,
    staffId: actor.staff?.id ?? null,
    apiKeyId: actor.apiKeyId ?? null,
    sessionId: scopeSessionId(actor),
    overrideOf: req.overrideOf ?? null,
    idempotencyKey: req.idempotencyKey,
    requestHash,
    method: req.input.method,
    tagId: actor.tag?.tagId ?? null,
    ...(req.via ? { via: req.via } : {}),
    clientTs: req.clientTs,
    now: ctx.clock.now(),
  };
}

/** Fail only the owned pending generation, preserving retryability when it stayed pristine. */
export function failActionClaimStmt(
  db: D1Database,
  claim: Claim,
  claimAt: number,
  observedAmbiguous = false,
): D1PreparedStatement {
  const pristine = pristineClaimFence(claim);
  return failPendingActionClaimStmt(db, claim, claimAt, observedAmbiguous, pristine);
}

/** A same-batch upper bound permits preplanning every authenticated history page. */
const historyCapacities = new WeakMap<Candidate, number>();

export function rememberHistoryCapacities(
  candidates: readonly Candidate[] | null,
  result: D1Result | { success: false } | undefined,
): void {
  if (!candidates || !result || result.success === false || !result.results) return;
  const counts = new Map<string, number>();
  for (const row of result.results) {
    if (
      !row ||
      typeof row !== 'object' ||
      !('id' in row) ||
      !('n' in row) ||
      typeof row.id !== 'string' ||
      typeof row.n !== 'number' ||
      !Number.isSafeInteger(row.n) ||
      row.n < 0 ||
      counts.has(row.id)
    )
      return;
    counts.set(row.id, row.n);
  }
  for (const candidate of candidates) {
    const count = counts.get(candidate.pass.id);
    if (count !== undefined) historyCapacities.set(candidate, count);
  }
}

export const historyCapacity = (candidate: Candidate): number | undefined =>
  historyCapacities.get(candidate);
