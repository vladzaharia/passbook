import type { ProfilePreflight } from '../../../shared/contracts/scan-profile-checks.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { same } from './internal.ts';
import { pick } from './reduce-action.ts';
import type { Card } from './types.ts';

export interface CheckInProof {
  preflight: ProfilePreflight;
  continuation: string;
}

/** Only the lookup confirmation calls this; selecting or resolving a pass never does. */
export function manualCheckIn(
  s: MachineState,
  card: Card,
  actionId: string,
  env: Env,
  proof?: CheckInProof,
): Out {
  if (proof) {
    const { input, actionId: requested } = proof.preflight;
    if (
      !s.online ||
      !proof.continuation ||
      requested !== actionId ||
      !('passId' in input) ||
      input.method !== 'manual' ||
      input.passId !== card.passId
    )
      return same(s);
  }
  if (
    !s.started ||
    s.block ||
    s.loop.s === 'checking' ||
    s.loop.s === 'applying' ||
    s.loop.s === 'reviewing'
  )
    return same(s);
  const action = card.actions.find((a) => a.id === actionId);
  if (action?.kind !== 'check_in' || !action.available || action.lock) return same(s);
  const input = {
    method: 'manual' as const,
    passId: card.passId,
    sig: `p:${card.passId}`,
    id: env.id(),
    at: env.now,
  };
  const result = pick(
    {
      ...s,
      overlay: null,
      card: null,
      loop: {
        s: 'member',
        input,
        card,
        since: env.now,
        band: null,
        picker: null,
        held: null,
        locked: false,
      },
    },
    { type: 'pick', actionId },
    proof ? { ...env, id: () => proof.preflight.idempotencyKey } : env,
  );
  if (proof)
    for (const cmd of result.cmds) if (cmd.c === 'act') cmd.continuation = proof.continuation;
  return result;
}
