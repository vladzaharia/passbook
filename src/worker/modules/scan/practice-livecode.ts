import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ScanCodeInput } from '../../../shared/contracts/scan-act.ts';
import {
  isLiveCodePersona,
  LIVECODE_CASE_BY_PERSONA,
  type LiveCodeCase,
} from '../../../shared/staff-training/livecode-cases.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { type ScanActor, scopeSessionId } from './actor.ts';
import { cleanCode, codeKeyOf } from './codes.ts';
import { blankOutcome } from './outcome.ts';
import { livecodePersonaByCode } from './repo-practice-livecode.ts';

/**
 * The LiveCode practice case a camera or reader read names, only for a Test mirror's own practice pass.
 * Null with no read for a Live actor, an admin, a terminal or key, an admin scope, a tag, a typed code or
 * a lookup pick (those take the door's normal path), and for a pass that has a rolling row.
 */
export async function livecodeCaseOf(
  ctx: ServiceContext,
  actor: ScanActor,
  input: ScanCodeInput | { tag: unknown },
  scope?: unknown,
): Promise<LiveCodeCase | null> {
  if (actor.mode !== 'test' || actor.principal !== 'scanner' || actor.terminal || actor.apiKeyId)
    return null;
  if (scope || !('code' in input) || (input.method !== 'camera' && input.method !== 'wedge'))
    return null;
  const sessionId = scopeSessionId(actor);
  const key = sessionId ? codeKeyOf(cleanCode(input.code)) : null;
  if (!sessionId || !key) return null;
  const row = await livecodePersonaByCode(
    ctx.env.DB,
    actor.orgId,
    sessionId,
    await scanCodeDigest(key),
  );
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
