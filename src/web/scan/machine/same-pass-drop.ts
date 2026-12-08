/** The reply for a check that read a pass another input read first (INPUTS 3.2). */
import type { ScanInput } from '../input/types.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out } from './internal.ts';
import { learnPass, samePassRepeat } from './same-pass.ts';
import type { Cmd, ScanOutcome } from './types.ts';
import { tuckCard } from './verdict.ts';

/** The first read's verdict stands: this one ends without a card, a tone or a second check-in. */
export function dropRepeat(
  s: MachineState,
  input: ScanInput,
  outcome: ScanOutcome,
  env: Env,
): Out | null {
  const passId = outcome.card?.passId;
  if (passId === undefined || outcome.kind === 'ready' || outcome.local) return null;
  if (!samePassRepeat(s, input, passId)) return null;
  const tuck = tuckCard(s, env.now);
  const cmds: Cmd[] = [...tuck.cmds];
  if (s.camera === 'live' && !s.pausedReason) cmds.push({ c: 'camera', op: 'resume' });
  const learned = learnPass(s, input, passId);
  return out(
    {
      ...learned,
      ...tuck.patch,
      loop: { s: 'ready', since: env.now, hint: 0 },
      lastActivity: env.now,
    },
    cmds,
  );
}
