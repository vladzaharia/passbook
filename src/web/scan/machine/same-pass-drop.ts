/** The reply for a check that read a pass another input read first (INPUTS 3.2). */
import type { ScanInput } from '../input/types.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out } from './internal.ts';
import { presentOutcome } from './present.ts';
import { learnPass, samePassRepeat } from './same-pass.ts';
import type { Cmd, Loop, ScanOutcome } from './types.ts';
import { tuckCard } from './verdict.ts';

/** What the cut-in read stopped: Buddy goes back to the held card's beat. */
function heldBeat(s: MachineState, loop: Loop): Extract<Cmd, { c: 'beat' }>['beat'] | null {
  if (loop.s === 'member') return 'look';
  if (loop.s !== 'verdict') return null;
  const posture = s.armed || s.posture === 'door' ? 'door' : 'desk';
  return presentOutcome(loop.outcome, posture, {
    holdResults: s.prefs.holdResults,
    retryAfterMs: loop.outcome.retryAfterMs,
  }).beat;
}

/** The first read's verdict stands: this one ends without a card, a tone or a second check-in. */
export function dropRepeat(
  s: MachineState,
  input: ScanInput,
  outcome: ScanOutcome,
  env: Env,
): Out | null {
  const passId = outcome.card?.passId;
  if (passId === undefined || outcome.local) return null;
  const hold = s.verdictHold?.inputId === input.id ? s.verdictHold : undefined;
  const shown = hold?.loop.s === 'verdict' ? hold.loop.outcome : null;
  // A failure on screen, or a check-in that the first read did not make, is never covered by a drop.
  if (shown && (shown.kind === 'system' || (outcome.kind === 'ok' && shown.kind !== 'ok')))
    return null;
  if (!samePassRepeat(s, input, passId)) return null;
  const { verdictHold: _held, ...rest } = learnPass(s, input, passId, false);
  const cmds: Cmd[] = [];
  if (s.camera === 'live' && !s.pausedReason) cmds.push({ c: 'camera', op: 'resume' });
  // The first read's card was up when this read began: it comes back exactly as it was, card untouched.
  if (hold) {
    const beat = heldBeat(s, hold.loop);
    if (beat) cmds.push({ c: 'beat', beat });
    return out(
      {
        ...rest,
        loop: hold.loop,
        ignore: hold.ignore,
        overlay: hold.overlay,
        lastActivity: env.now,
      },
      cmds,
    );
  }
  const tuck = tuckCard(s, env.now);
  return out(
    {
      ...rest,
      ...tuck.patch,
      loop: { s: 'ready', since: env.now, hint: 0 },
      lastActivity: env.now,
    },
    [...tuck.cmds, ...cmds],
  );
}
