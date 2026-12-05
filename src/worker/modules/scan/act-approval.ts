import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { answerWithoutRow } from './act-answer.ts';
import { commitCheckIn } from './act-check-in.ts';
import { type ActRequest, claimOf, failActionClaimStmt } from './act-claim.ts';
import {
  approvalStop,
  CommittedScanUnconfirmed,
  type Override,
  StaleScanAuthority,
} from './act-override.ts';
import { loadActOverride, overrideDecision } from './act-override-spend.ts';
import type { ActionHistoryPreflight, ActionPreflight } from './act-preflight.ts';
import { loadRedeem } from './act-redeem.ts';
import type { StopContext } from './act-stop.ts';
import { finishEffectStop, valueRefusal } from './act-value-guard.ts';
import { scopeSessionId } from './actor.ts';
import { pinDecision } from './approval-pin.ts';
import { approveAsDecision, loadApproveAs, ringApprovedInName } from './approve-as.ts';
import type { CredentialTombstoneSnapshot } from './credential-input.ts';
import { policyActor } from './dto.ts';
import { amountOf, ScanEffectStop } from './effects-value.ts';
import type { ScanActor } from './guard.ts';
import { needsOf } from './help-raise-facts.ts';
import type { PreparedPhotoGrant } from './member-photo.ts';
import { hardLimited } from './occupancy/place.ts';
import { closeHelpOnDevice } from './override-close-help.ts';
import { practicePinApprover } from './practice-manager.ts';
import { approvalReservationPredicate } from './repo-act-approval.ts';
import { scanReadAuthority } from './repo-read-authority.ts';
import { passAnswerFence, underAuthorityCtes } from './repo-read-fences.ts';
import { ObservedScanAmbiguity } from './repo-scan-effect.ts';
import { pristineClaimFence, releaseClaimStmt } from './repo-scans.ts';
import type { Found } from './resolve.ts';
import { overridePolicyKind, scanPolicy } from './rules.ts';
import type { ScanEvaluation } from './scan-evaluation.ts';
import { ANY_MANAGER, type PinStaffSnapshot, preparePinReservation } from './staff-pin.ts';

interface ActionApprovalInput {
  ctx: ServiceContext;
  actor: ScanActor;
  authorityActor: ScanActor;
  req: ActRequest;
  scanId: string;
  claimAt: number;
  requestHash: string;
  credentials: CredentialTombstoneSnapshot;
  found: Found;
  action: ResolvedScanAction;
  override: Override | null;
  preflight: ActionPreflight;
  history: ActionHistoryPreflight | null;
  photo: PreparedPhotoGrant | null;
  undoWindow: number;
  approver: readonly PinStaffSnapshot[];
  stopFor(action: ResolvedScanAction | null): StopContext;
  onFailureCommitted(): void;
}

/** Reserve a PIN only after the evaluated action actually requires approval. */
export async function executeApprovedAction(input: ActionApprovalInput): Promise<ScanEvaluation> {
  const {
    ctx,
    actor,
    authorityActor,
    req,
    scanId,
    claimAt,
    requestHash,
    credentials,
    found,
    action,
    override,
    preflight,
    history,
    photo,
    undoWindow,
    approver,
    stopFor,
    onFailureCommitted,
  } = input;
  const pa = policyActor(actor);
  const settleEffectStop = (stop: ScanEffectStop) =>
    finishEffectStop(
      stopFor(action),
      found,
      action,
      stop,
      {
        actor: authorityActor,
        event: found.admission?.event ?? null,
        templateId: found.pass.templateId,
        passFence: preflight.passFence,
      },
      req,
    );
  const sized = action.kind === 'add' || action.kind === 'take';
  const max = typeof action.amount === 'object' ? action.amount.max : null;
  // A type that asks for a Manager, or an override that only a Manager may grant, is never satisfied by a Desk PIN or Approve as.
  const deskOk =
    needsOf(
      override ? overridePolicyKind(override.reason, override.scan.outcome) : 'act',
      actor,
      action,
      sized && max !== null && amountOf(action, req.amount) > max,
    ) === 'desk';
  const checks = [
    scanPolicy(pa, {
      kind: 'act',
      minRole: action.minRole,
      ...(sized
        ? {
            amount: amountOf(action, req.amount),
            max,
          }
        : {}),
    }),
    ...(actor.tag?.confirm === 'manager' ? [scanPolicy(pa, { kind: 'tag_confirm' })] : []),
    ...(override
      ? [
          // The door's own letInAgain follows the scan to whoever overrides it; `never` closes it for the desk.
          scanPolicy(
            {
              ...pa,
              settings: {
                ...pa.settings,
                hardLimit:
                  override.doorHardLimit ||
                  (found.occupancy ? hardLimited(found.occupancy.spec) : false) ||
                  found.admission?.event?.hardLimit === true,
                ...(override.doorLetInAgain ? { letInAgain: override.doorLetInAgain } : {}),
              },
            },
            { kind: overridePolicyKind(override.reason, override.scan.outcome) },
          ),
        ]
      : []),
  ];
  if (
    checks.some((check) => !check.allow) &&
    (!checks.every((check) => check.allow || check.why === 'needs_approval') ||
      (!req.approval && !req.redeem && !req.approveAs && !req.override))
  ) {
    return {
      outcome: await answerWithoutRow(stopFor(action), approvalStop(found), {
        actor: authorityActor,
        event: found.admission?.event ?? null,
        templateId: found.pass.templateId,
        passFence: preflight.passFence,
      }),
      evaluatedSnapshot: found.liveCandidate ?? null,
      credentialContext: credentials,
    };
  }
  if (action.kind !== 'check_in') {
    const refusal = await valueRefusal(ctx, actor, found, action, req);
    if (refusal)
      return {
        outcome: await settleEffectStop(refusal),
        evaluatedSnapshot: found.liveCandidate ?? null,
        credentialContext: credentials,
      };
  }
  const needsApproval = checks.some((check) => !check.allow);
  const approval = needsApproval ? req.approval : undefined;
  const redeemed =
    needsApproval && !approval && req.redeem
      ? await loadRedeem(ctx, actor, req.redeem, requestHash, found.pass.id, deskOk)
      : null;
  const overridden =
    needsApproval && !approval && !redeemed && req.override
      ? await loadActOverride(ctx, actor, req, requestHash, found.pass.id, action.id, deskOk)
      : null;
  // Approve as (D29): read and refused here, before anything is reserved; the grant re-fences the named person.
  const approvedAs =
    needsApproval && !approval && !redeemed && !overridden && req.approveAs
      ? await loadApproveAs(ctx, authorityActor, req.approveAs, deskOk)
      : null;
  const now = ctx.clock.now();
  if (!found.liveCandidate) throw new StaleScanAuthority();
  const ownedClaim = claimOf(ctx, authorityActor, req, scanId, requestHash);
  const original = pristineClaimFence(ownedClaim);
  const inner = passAnswerFence(authorityActor, found.liveCandidate, {
    photo: false,
    refs: credentials.credentialTombstoneRefs,
    staged: true,
  });
  if (!inner) throw new StaleScanAuthority();
  const staged = underAuthorityCtes(
    scanReadAuthority(authorityActor, {
      now,
      event: found.admission?.event ?? null,
      templateId: found.pass.templateId,
    }),
    inner,
  );
  const guard = approvalReservationPredicate(scanId, claimAt, original, {
    sql: staged.sql,
    params: [],
    ctes: staged.ctes,
    cteParams: staged.params,
  });
  // The practice PIN is Sam's on a practice mirror only: no real PIN is read and no lockout counter moves.
  const practiceSam = approval
    ? await practicePinApprover(
        ctx,
        {
          orgId: authorityActor.orgId,
          mode: authorityActor.mode,
          sessionId: scopeSessionId(authorityActor),
        },
        approval.pin,
      )
    : null;
  const reservation =
    approval && !practiceSam
      ? preparePinReservation(
          ctx,
          {
            scannerId: authorityActor.scanner?.id ?? authorityActor.actorKey,
            orgId: authorityActor.orgId,
            staffId: approval.staffId ?? ANY_MANAGER,
            ...(approval.staffId ? {} : { testedManagers: approver.length }),
          },
          guard,
        )
      : null;
  let failureCommitted = false;
  const recordFailure = () => {
    failureCommitted = true;
    onFailureCommitted();
  };
  try {
    const { held } = preflight;
    const failure = {
      failureStatements: [failActionClaimStmt(ctx.env.DB, ownedClaim, claimAt)],
      onFailureCommitted: recordFailure,
    };
    // No one approves their own request unless no one else can: then the requester confirms with `alone` and their PIN.
    const self = authorityActor.staff?.id ?? null;
    const others = approver.filter((a) => a.id !== self);
    const mine = approver.find((a) => a.id === self) ?? null;
    const alone = approval?.alone === true && others.length === 0 && mine !== null;
    const pool = alone && mine ? [mine] : others;
    const results = reservation ? await ctx.env.DB.batch(reservation.stmts) : [];
    const verified =
      practiceSam ??
      (reservation && approval
        ? await (approval.staffId && !alone
            ? reservation.verify(results, pool[0] ?? null, approval.pin, true, failure, deskOk)
            : reservation.verifyAny(results, pool, approval.pin, failure, false, deskOk))
        : null);
    if (reservation && !verified) throw new StaleScanAuthority();
    const decided = approvedAs
      ? approveAsDecision(approvedAs)
      : overridden
        ? await overrideDecision(ctx, authorityActor, overridden)
        : verified
          ? await pinDecision(ctx, authorityActor, verified.id)
          : null;
    const commit = () =>
      commitCheckIn({
        ctx,
        actor,
        authorityActor,
        req,
        scanId,
        claimAt,
        requestHash,
        found,
        action,
        override,
        approvedBy:
          approvedAs?.tapperId ??
          verified?.id ??
          redeemed?.approver.id ??
          overridden?.approver.id ??
          null,
        approvedRole:
          verified?.role ?? redeemed?.approver.role ?? overridden?.approver.role ?? null,
        approvedAuthEpoch:
          verified?.authEpoch ??
          redeemed?.approver.authEpoch ??
          overridden?.approver.authEpoch ??
          null,
        ...(approvedAs
          ? {
              approvedAs: {
                staffId: approvedAs.named.id,
                role: approvedAs.named.role === 'manager' ? 'manager' : 'desk',
                authEpoch: approvedAs.named.authEpoch,
              },
            }
          : {}),
        ...(decided ? { decided } : {}),
        ...(redeemed ? { approvedRedeem: redeemed.redeem } : {}),
        ...(overridden ? { approvedOverride: overridden.spend } : {}),
        approvedSole: alone,
        reservation,
        credentialTombstoneRefs: credentials.credentialTombstoneRefs,
        credentialKeysetCommitment: credentials.credentialKeysetCommitment,
        undoWindow,
        preflight,
        held,
        history,
        photo,
        onFailureCommitted: recordFailure,
      });
    const outcome = await commit().catch((error: unknown) => {
      if (error instanceof ScanEffectStop) return settleEffectStop(error);
      throw error;
    });
    if (overridden && outcome.kind === 'ok' && !outcome.replay)
      await closeHelpOnDevice(ctx, authorityActor, overridden.spend);
    if (approvedAs && outcome.kind === 'ok' && !outcome.replay)
      await ringApprovedInName(ctx, authorityActor, approvedAs, scanId);
    return {
      outcome,
      evaluatedSnapshot: found.liveCandidate ?? null,
      credentialContext: credentials,
    };
  } catch (error) {
    // A fence refusal says SCAN_STAFF_CHANGED; if the cap or the named person is the cause, answer as that instead.
    if (approvedAs && error instanceof AppError && error.code === 'SCAN_STAFF_CHANGED')
      await loadApproveAs(ctx, authorityActor, approvedAs.named.id, deskOk);
    if (reservation && !failureCommitted && !(error instanceof CommittedScanUnconfirmed))
      await reservation.refund({
        failureStatements: [
          ...(error instanceof StaleScanAuthority
            ? [releaseClaimStmt(ctx.env.DB, scanId, claimAt, pristineClaimFence(ownedClaim))]
            : []),
          failActionClaimStmt(
            ctx.env.DB,
            ownedClaim,
            claimAt,
            error instanceof ObservedScanAmbiguity,
          ),
        ],
        onFailureCommitted: recordFailure,
      });
    throw error;
  } finally {
    await reservation?.refund();
  }
}
