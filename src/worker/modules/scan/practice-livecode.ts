import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ScanCodeInput } from '../../../shared/contracts/scan-act.ts';
import {
  isLiveCodePersona,
  LIVECODE_CASE_BY_PERSONA,
  type LiveCodeCase,
} from '../../../shared/staff-training/livecode-cases.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { blankOutcome } from './outcome.ts';
import { livecodePersonaByCode, livecodePersonaByPass } from './repo-practice-livecode.ts';

/**
 * The LiveCode practice case a read names, only on a Test mirror's own practice pass. A Live actor, a tag
 * and any other pass return null with no read, so the door's own resolve and act are the only path there.
 */
export async function livecodeCaseOf(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanCodeInput | { tag: unknown },
): Promise<LiveCodeCase | null> {
  if (actor.mode !== 'test' || 'tag' in input) return null;
  const sessionId = scopeSessionId(actor);
  if (!sessionId) return null;
  let row: { persona_id: string } | null = null;
  if ('passId' in input)
    row = await livecodePersonaByPass(ctx.env.DB, actor.orgId, sessionId, input.passId);
  else if ('code' in input) {
    const key = codeKeyOf(cleanCode(input.code));
    if (key) row = await livecodePersonaByCode(ctx.env.DB, actor.orgId, sessionId, key);
  }
  return row && isLiveCodePersona(row.persona_id) ? LIVECODE_CASE_BY_PERSONA[row.persona_id] : null;
}

/**
 * A forced refusal: no scan row, no miss and no counter, so the practice never touches a door's limits.
 * Read straight from the case; nothing waits on a pill.
 */
export function forcedLiveCodeRefusal(c: LiveCodeCase): ScanOutcome {
  return {
    ...blankOutcome('refused', {
      approvals: false,
      counts: { today: 0, event: null, asOf: 0, configRev: 0 },
    }),
    reason: c.reason,
    code: c.code,
  };
}

/** The admitting case's outcome gets the LiveCode fact; every other outcome is returned as it is. */
export function withLiveCodeFact(c: LiveCodeCase | null, outcome: ScanOutcome): ScanOutcome {
  return c?.liveCode && (outcome.kind === 'ok' || outcome.kind === 'ready')
    ? { ...outcome, liveCode: c.liveCode, code: c.code }
    : outcome;
}
