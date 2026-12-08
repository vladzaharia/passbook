/** The desk's member card, and the answer rules that go with the first read of a check (AC 3.4). */
import { CODE128_SINGLE_READ } from '../camera/single-read.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out } from './internal.ts';
import { begin } from './reduce-read.ts';
import { learnPass, unlessRepeat } from './same-pass.ts';
import type { Card, Cmd, Loop, ScanOutcome } from './types.ts';
import { raiseCard } from './verdict.ts';

type Checking = Extract<Loop, { s: 'checking' }>;

/** The desk's member card opened. */
export function enterMember(
  s: MachineState,
  l: Checking,
  outcome: ScanOutcome,
  card: Card,
  env: Env,
): Out {
  const { now } = env;
  const raised = raiseCard(s, 'panel', l.input.id, now);
  const cmds: Cmd[] = [];
  if (s.camera === 'live' && !s.pausedReason) cmds.push({ c: 'camera', op: 'resume' });
  cmds.push(...raised.cmds, { c: 'beat', beat: 'look' });
  cmds.push({ c: 'announce', text: card.title, polite: true });
  const taught = learnPass(s, l.input, card.passId, true);
  const next = unlessRepeat(taught, l.next);
  const opened: MachineState = {
    ...taught,
    ...raised.patch,
    verdictHold: undefined,
    loop: {
      s: 'member',
      input: l.input,
      card,
      since: now,
      band: null,
      picker: null,
      held: s.pipe ? next : null,
      locked: false,
      key: l.key,
    },
    counts: outcome.counts.asOf >= (s.counts?.asOf ?? 0) ? outcome.counts : s.counts,
    lastActivity: now,
  };
  // A pipelined request is behind this card: the parked read waits for it too.
  if (s.pipe || !next) return out(opened, cmds);
  const b = begin(opened, next, env);
  return out(b.state, [...cmds, ...b.cmds]);
}

/**
 * Check in more answers as the first pass it made. The card should still be about the person scanned:
 * their display and card come from the verdict the group was started from, the newest scan.
 */
export function leadOf(s: MachineState, o: ScanOutcome): ScanOutcome {
  const lead = s.recent[0]?.outcome;
  if (!o.group || !lead?.bundle || !lead.display) return o;
  return { ...o, display: lead.display, template: lead.template ?? o.template, card: lead.card };
}

/** A single-read Code 128 the server does not know waits for a confirming read before red. */
export const holdsUnknown = (s: MachineState, l: Loop, o: ScanOutcome): boolean =>
  CODE128_SINGLE_READ &&
  l.s === 'checking' &&
  !l.next &&
  !s.pipe &&
  l.input.method === 'camera' &&
  l.input.format === 'code128' &&
  o.kind === 'refused' &&
  o.reason === 'not_found';
