/** Pipelining (speed C2): a second check-in in flight, shown in read order. */
import type { ScanInput } from '../input/types.ts';
import { SCAN_TIMING } from '../timing.ts';
import type { Env, MachineState, Out, Pipe } from './internal.ts';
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
    // A one-shot arm belongs to the person in front of the lens: the next code waits for A's verdict.
    (s.armed !== null && !s.armed.sticky) ||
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
  if (key === l.key) return null;
  const draft = doorDraft(s);
  const cmds: Cmd[] = [{ c: 'act', key, input, draft }];
  return out(
    { ...s, pipe: { input, key, since: env.now, draft, reply: null }, lastActivity: env.now },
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
  return land(asLoop(s, parked(s.loop)), p, env);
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

/** The read parked behind the loop, wherever it waits. */
const parked = (l: MachineState['loop']): ScanInput | null =>
  l.s === 'verdict' ? l.next : l.s === 'member' || l.s === 'reviewing' ? l.held : null;

function land(state: MachineState, p: Pipe, env: Env): Out {
  const r = p.reply;
  if (!r) return same(state);
  return r.type === 'answer' ? answer(state, r, env, p.draft) : fail(state, r, env);
}

/**
 * The loop is leaving a verdict or a card with a pipelined request behind it: show its
 * reply, or let it take the open slot while it waits. `null` when there is none.
 */
export function leaveToPipe(s: MachineState, env: Env): Out | null {
  const l = s.loop;
  const p = s.pipe;
  if (!p || !(l.s === 'verdict' || l.s === 'member' || l.s === 'reviewing')) return null;
  if (p.reply) return land(asLoop(s, parked(l)), p, env);
  const tuck = tuckCard(s, env.now);
  // The spinner and the tone run from the handover; the host's own timer keeps the request's timeout.
  const state = asLoop(s, parked(l));
  const loop = state.loop.s === 'checking' ? { ...state.loop, since: env.now } : state.loop;
  return out({ ...state, loop, ...tuck.patch, lastActivity: env.now }, tuck.cmds);
}
