/** Pipelining (speed C2): a second check-in in flight, shown in read order. */
import type { ScanInput } from '../input/types.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out, same } from './internal.ts';
import { answer, fail } from './reduce-answer.ts';
import { doorDraft, readFate } from './reduce-read.ts';
import type { Cmd, ScanEvent, ScanOutcome } from './types.ts';
import { tuckCard } from './verdict.ts';

type Of<T extends ScanEvent['type']> = Extract<ScanEvent, { type: T }>;

/** A refusal or a heads-up holds for staff; an ok or a system line may be replaced after OK_MIN_DISPLAY. */
const cuttable = (o: ScanOutcome) => o.kind === 'ok' || o.kind === 'queued' || o.kind === 'system';

/** When a landed reply may replace the verdict on screen: 0 if nothing is held back, null until the verdict closes. */
export function pipeGate(s: MachineState): number | null {
  const l = s.loop;
  if (l.s === 'verdict') return cuttable(l.outcome) ? l.since + SCAN_TIMING.OK_MIN_DISPLAY : null;
  return l.s === 'ready' || l.s === 'paused' ? 0 : null;
}

/** A different code read while the open request is in flight, sent as the second request. */
export function tryPipe(s: MachineState, input: ScanInput, env: Env): Out | null {
  const l = s.loop;
  if (
    l.s !== 'checking' ||
    l.next ||
    s.pipe ||
    SCAN_TIMING.MAX_IN_FLIGHT < 2 ||
    !s.online ||
    s.offline.mode !== 'stop' ||
    input.local ||
    input.tag ||
    !(s.posture === 'door' || s.armed !== null) ||
    readFate(s, input, env.now) !== 'park'
  )
    return null;
  const retry = s.unsure.find(
    (u) =>
      (u.sig === input.sig || (input.passId !== undefined && u.passId === input.passId)) &&
      env.now - u.at < SCAN_TIMING.UNSURE_RETRY_WINDOW,
  );
  const key = retry?.key ?? input.id;
  const cmds: Cmd[] = [{ c: 'act', key, input, draft: doorDraft(s) }];
  return out(
    { ...s, pipe: { input, key, since: env.now, reply: null }, lastActivity: env.now },
    cmds,
  );
}

/** The pipelined request, standing in as the loop's own so `answer` and `fail` treat it as usual. */
function asLoop(s: MachineState, next: ScanInput | null): MachineState {
  const p = s.pipe;
  if (!p) return s;
  return {
    ...s,
    pipe: null,
    loop: { s: 'checking', input: p.input, key: p.key, since: p.since, slow: false, next },
  };
}

/** Shows the landed reply now, if the loop is not holding it back. */
export function flushPipe(s: MachineState, env: Env): Out {
  const p = s.pipe;
  const gate = pipeGate(s);
  if (!p?.reply || gate === null || env.now < gate) return same(s);
  const next = s.loop.s === 'verdict' ? s.loop.next : null;
  const state = asLoop(s, next);
  return p.reply.type === 'answer' ? answer(state, p.reply, env) : fail(state, p.reply, env);
}

/** An answer or failure for the pipelined request: held until its turn. */
export function pipeReply(s: MachineState, ev: Of<'answer'> | Of<'fail'>, env: Env): Out {
  if (!s.pipe) return same(s);
  const next: MachineState = { ...s, pipe: { ...s.pipe, reply: ev } };
  return flushPipe(next, env);
}

/** The pipelined request got no reply in time: it fails like any request, in its turn. */
export function pipeTimeout(s: MachineState, env: Env): Out {
  if (!s.pipe || s.pipe.reply) return same(s);
  return pipeReply(s, { type: 'fail', key: s.pipe.key, error: 'timeout' }, env);
}

/**
 * A verdict is leaving with a pipelined request behind it: show its reply, or let it
 * take the open slot while it waits. `null` when there is none.
 */
export function leaveToPipe(s: MachineState, env: Env): Out | null {
  const l = s.loop;
  if (l.s !== 'verdict' || !s.pipe) return null;
  if (s.pipe.reply) {
    const state = asLoop(s, l.next);
    const r = s.pipe.reply;
    return r.type === 'answer' ? answer(state, r, env) : fail(state, r, env);
  }
  const tuck = tuckCard(s, env.now);
  return out({ ...asLoop(s, l.next), ...tuck.patch, lastActivity: env.now }, tuck.cmds);
}
