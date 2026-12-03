import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import { exactStmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { planAccessReads } from './access.ts';
import { type ActionPreflightReadPlan, prepareCheckInReads } from './act-preflight.ts';
import { admissionEventIds } from './admission.ts';
import { localDay } from './counts.ts';
import type { ScanActor } from './guard.ts';
import { capacityStmt } from './repo-act-gate-preflight.ts';
import { admissionFromMergedRow, admissionMergedStmt } from './repo-admission.ts';
import { type SpecFenceRow, specFenceSql } from './repo-pass-fence-predicates.ts';
import type { CandidateMatchInput } from './repo-resolve-candidates.ts';
import {
  readScanEffectsStmt,
  specEffectFromRows,
  specEffectScopes,
} from './repo-scan-effect-snapshots.ts';
import { specPass } from './repo-spec-pass.ts';
import type { Found } from './resolve.ts';

/** How often the speculative reads of a claim were used (read by the door budget test). */
export const specStats = { hit: 0, miss: 0 };

const SPEC_READS = 3;

/**
 * The preflight of a check-in, read in the claim's own batch (one trip fewer) for the pass the
 * credential names. Only a hint: `preflight` uses it when every fact it compares equals the one a
 * preflight batch would read now, and answers null (a miss) otherwise.
 */
export interface SpecReads {
  /** The clock of the claim: the fence and the gate scope are keyed on it. */
  now: number;
  stmts: D1PreparedStatement[];
  /** The event of the actor (null when none): the admission and capacity are keyed on it. */
  eventId: string | null;
  /** Take the results of `stmts` (in order) once the claim batch has run. */
  load(results: readonly D1Result[]): void;
  /** The preflight plan of `found`, answered from the loaded reads; null when anything differs. */
  preflight(
    ctx: ServiceContext,
    actor: ScanActor,
    found: Found,
    action: ResolvedScanAction,
  ): Promise<ActionPreflightReadPlan | null>;
}

export function planSpecReads(
  ctx: ServiceContext,
  actor: ScanActor,
  input: CandidateMatchInput,
  now: number,
): SpecReads {
  const db = ctx.env.DB;
  const spec = specPass(actor, input);
  const eventId = actor.event?.id ?? null;
  const scopes = specEffectScopes(
    [eventId, actor.settings.checkIn?.eventId],
    localDay(actor.gateAt ?? now, actor.timeZone),
  );
  const fence = specFenceSql(spec);
  const stmts = [
    exactStmt(db, fence.sql, fence.params),
    readScanEffectsStmt(db, spec.ref, scopes, spec),
    admissionMergedStmt(db, actor.orgId, spec.ref, eventId, !!actor.event, spec),
    ...(eventId ? [capacityStmt(db, actor, spec.ref, eventId, spec)] : []),
  ];
  let loaded: readonly D1Result[] | null = null;
  return {
    now,
    stmts,
    eventId,
    load(results) {
      loaded = results.length === stmts.length ? results : null;
    },
    async preflight(pctx, pactor, found, action) {
      if (!loaded) return null;
      // A scan that crossed midnight keys its gate on the day the claim did not read.
      if (localDay(pctx.clock.now(), pactor.timeZone) !== localDay(now, pactor.timeZone))
        return null;
      const checkIn = action.kind === 'check_in';
      if (checkIn && (admissionEventIds(pactor, found)[0] ?? null) !== eventId) return null;
      // Zones of an Access card ride a batch of their own.
      if (planAccessReads(pctx, pactor, found)) return null;
      const plan = prepareCheckInReads(pctx, pactor, found, action, now);
      if (!plan || plan.keys.eventId !== (checkIn ? eventId : null)) return null;
      const { gate, presenceScope, prepared, held } = plan.keys;
      const passFence = await prepared.completeSpec(
        loaded[0]?.results?.[0] as SpecFenceRow | undefined,
      );
      if (!passFence) return null;
      const effect = specEffectFromRows(
        (loaded[1]?.results ?? []) as Parameters<typeof specEffectFromRows>[0],
        gate,
        presenceScope,
        scopes,
      );
      if (!effect) return null;
      const heldGate = held.finish([
        { results: effect.holder, success: true } as unknown as D1Result,
        ...(loaded.length === SPEC_READS + 1 && plan.keys.eventId
          ? [loaded[SPEC_READS] as D1Result]
          : []),
      ]);
      if (!heldGate) return null;
      const admission = admissionFromMergedRow(
        (loaded[2]?.results?.[0] ?? null) as Parameters<typeof admissionFromMergedRow>[0],
      );
      const current = {
        gate,
        presenceScope,
        prepared,
        passFence,
        observed: effect.observed,
        held: heldGate,
        specHold: checkIn ? { rules: { raw: passFence.rules } } : {},
      };
      return {
        ...plan,
        stmts: [],
        finish: async () => {},
        current: () => current,
        ...(checkIn ? { admission: { eventId, ...admission } } : {}),
      };
    },
  };
}
