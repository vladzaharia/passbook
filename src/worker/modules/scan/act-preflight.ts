import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  type HeldGateReadPlan,
  type HeldGateSnapshot,
  heldGateReads,
} from './act-gate-preflight.ts';
import { hasAdmissionRules, passRulesOf } from './admission.ts';
import type { AdmissionPreread } from './admission-types.ts';
import type { PendingDisplayHistorySource } from './display-history-pending.ts';
import type { PreloadedDisplayHistory } from './display-history-plan.ts';
import { gateScope } from './gate.ts';
import type { ScanActor } from './guard.ts';
import {
  type ActionPassFence,
  type PreparedActionPassFence,
  prepareActionPassFence,
} from './repo-act-pass-fence.ts';
import type * as gates from './repo-gates.ts';
import type { SpecHold } from './repo-scan-checks.ts';
import * as snapshots from './repo-scan-effect.ts';
import type { Found } from './resolve.ts';

export interface ActionPreflight {
  gate: gates.GateKey;
  presenceScope: string;
  prepared: PreparedActionPassFence;
  passFence: ActionPassFence;
  observed: snapshots.ObservedScanEffect;
  /** Holder and capacity, read with the pass and effect: the commit's compare-and-swap proves them current. */
  held: HeldGateSnapshot;
  /** A read in the claim batch: the commit holds what that read saw (connection; check-in rules). */
  specHold?: SpecHold;
}

export interface ActionHistoryPreflight {
  preloaded: PreloadedDisplayHistory;
  source: PendingDisplayHistorySource;
}

/** What a preflight reads and keys on: a speculative read is compared against it. */
export interface PreflightKeys {
  gate: gates.GateKey;
  presenceScope: string;
  /** The event whose admission and capacity the check-in reads (null for a value action). */
  eventId: string | null;
  prepared: PreparedActionPassFence;
  held: HeldGateReadPlan;
}

export interface ActionPreflightReadPlan {
  stmts: D1PreparedStatement[];
  finish(results: readonly (D1Result | { success: false })[]): Promise<void>;
  current(): ActionPreflight | null;
  keys: PreflightKeys;
  /** History and presence the claim batch already read for the admission (a speculation hit). */
  admission?: AdmissionPreread;
}

/** Prepare the original pass and effect reads to ride the admission transaction. */
export function prepareCheckInReads(
  ctx: ServiceContext,
  actor: ScanActor,
  found: Found,
  action: ResolvedScanAction,
  /** The clock of a speculative read (the claim's), so the gate scope and the fence use one. */
  now: number = ctx.clock.now(),
): ActionPreflightReadPlan | null {
  const prepared = prepareActionPassFence(
    ctx.env.DB,
    found.pass,
    found.checkInRules,
    found.connectionGeneration,
    found.activeVersion,
    found.orgRevision,
    found.templateRevision,
    now,
    ctx.env,
    found,
    found.liveCandidate?.templateSnapshot?.raw,
    found.inactive !== undefined,
  );
  if (!prepared) return null;
  // Admission, presence and capacity belong to a check-in; a value action reads only its gate.
  const checkIn = action.kind === 'check_in';
  const eventId = checkIn
    ? (actor.event?.id ?? found.checkInRules?.eventId ?? actor.settings.checkIn?.eventId ?? null)
    : null;
  const admissionScope = eventId ? `event:${eventId}` : '';
  const configured =
    checkIn &&
    (hasAdmissionRules(passRulesOf(found)) ||
      hasAdmissionRules(actor.settings.checkIn) ||
      actor.settings.direction === 'out' ||
      actor.settings.direction === 'both');
  const scoped =
    action.repeat === 'once' && eventId ? admissionScope : gateScope(action, actor, now);
  const gate = {
    passId: found.pass.id,
    actionId: action.id,
    scope:
      configured && (found.checkInRules?.mode || actor.settings.checkIn?.mode)
        ? admissionScope
        : scoped,
  };
  const presenceScope = checkIn && (configured || actor.event) ? admissionScope : gate.scope;
  const heldReads = heldGateReads(ctx.env.DB, actor, gate, eventId);
  let current: ActionPreflight | null = null;
  return {
    stmts: [
      prepared.statement,
      snapshots.readScanEffectStmt(ctx.env.DB, gate, presenceScope),
      ...heldReads.stmts,
    ],
    async finish(results) {
      if (
        results.length !== 2 + heldReads.stmts.length ||
        !results.every((result): result is D1Result => result.success !== false)
      )
        return;
      const held = heldReads.finish(results.slice(2));
      const passFence = await prepared.complete(
        results[0]?.results?.[0] as { rules: string | null } | undefined,
      );
      if (passFence && held)
        current = {
          gate,
          presenceScope,
          prepared,
          passFence,
          observed: snapshots.scanEffectFromResult(results[1]),
          held,
        };
    },
    current: () => current,
    keys: { gate, presenceScope, eventId, prepared, held: heldReads },
  };
}
