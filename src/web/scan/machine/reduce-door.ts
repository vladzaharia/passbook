/** Door-side actions: closing a verdict, Let in again, arming, undo, and the held-code buttons. */
import { settleShown } from './ignore.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out, same } from './internal.ts';
import { leaveToPipe } from './pipeline.ts';
import { begin } from './reduce-read.ts';
import type { Cmd, Draft, ScanEvent } from './types.ts';
import { recentRow, tuckCard } from './verdict.ts';

type Of<T extends ScanEvent['type']> = Extract<ScanEvent, { type: T }>;

/** Verdict over, no desk card to keep: back to ready, the card tucks. */
export function toReady(s: MachineState, env: Env): Out {
  const piped = leaveToPipe(s, env);
  if (piped) return piped;
  const tuck = tuckCard(s, env.now);
  return out(
    {
      ...s,
      ...tuck.patch,
      loop: s.pausedReason
        ? { s: 'paused', reason: s.pausedReason }
        : { s: 'ready', since: env.now, hint: 0 },
      ignore: settleShown(s.ignore, env.now),
      pausedReason: undefined,
      pausedAt: s.pausedReason ? env.now : undefined,
      lastActivity: env.now,
    },
    tuck.cmds,
  );
}

/** The flood's tint fades and the card stays up (desk). */
export function settle(s: MachineState, env: Env): Out {
  const l = s.loop;
  if (l.s !== 'verdict' || !l.card) return toReady(s, env);
  if (l.next) return begin(s, l.next, env);
  return out({
    ...s,
    ignore: settleShown(s.ignore, env.now),
    loop: {
      s: 'member',
      input: l.input,
      card: l.card,
      since: env.now,
      band: l.outcome,
      picker: null,
      held: null,
      locked: false,
    },
  });
}

/** A verdict's hold ran out. */
export function closeVerdict(s: MachineState, env: Env): Out {
  const l = s.loop;
  if (l.s !== 'verdict') return same(s);
  const piped = leaveToPipe(s, env);
  if (piped) return piped;
  return l.next ? begin(s, l.next, env) : toReady(s, env);
}

export function dismiss(s: MachineState, env: Env): Out {
  const l = s.loop;
  if (l.s === 'verdict') {
    const piped = leaveToPipe(s, env);
    if (piped) return piped;
    if (l.next) return begin(s, l.next, env);
    if (l.settleAt !== null && l.card) return settle(s, env);
    return toReady(s, env);
  }
  if (l.s === 'member' && !l.picker) return toReady(s, env);
  return same(s);
}

/** "Let in again" and the stop-flag confirm: the same scan under a new key. */
export function override(s: MachineState, ev: Of<'override'>, env: Env): Out {
  const l = s.loop;
  // A Manager's PIN is the way past needs_approval, never a bare override.
  if (l.s !== 'verdict' || l.outcome.kind !== 'heads_up' || l.outcome.reason === 'needs_approval')
    return same(s);
  if (l.outcome.reason === 'offline_decide' || l.outcome.reason === 'quad_listed') {
    // Staff decide: save the read as unverified. The server checks it when the door is back online.
    const key = env.id();
    return out(
      {
        ...s,
        ignore: settleShown(s.ignore, env.now),
        loop: { s: 'checking', input: l.input, key, since: env.now, slow: false, next: l.next },
        lastActivity: env.now,
      },
      [{ c: 'offline.decide', key, input: l.input, unverified: true }],
    );
  }
  const draft: Draft = { actionId: ev.actionId, amount: null };
  if (l.outcome.reason === 'check_required') draft.confirmed = true;
  else if (l.outcome.scanId) {
    draft.override = true;
    draft.overrideOf = l.outcome.scanId;
  } else return same(s);
  return resend(s, l, draft, env);
}

export function confirmTicket(s: MachineState, ticketProof: string, env: Env): Out {
  const l = s.loop;
  if (l.s !== 'verdict' || !l.input.tag || !s.online || s.block || s.overlay || s.assign)
    return same(s);
  const ticket = l.outcome.tickets?.find((t) => t.ticketProof === ticketProof);
  if (!ticket || l.outcome.reason !== 'ambiguous' || l.outcome.kind !== 'refused') return same(s);
  const input = { ...l.input, ticketProof };
  const draft: Draft = { actionId: ticket.actionId, amount: null, confirmed: true };
  return resend(s, { ...l, input, card: null }, draft, env);
}

/** "Check in all N": the scanned pass again with `group: 'bundle'`, under a new key. */
export function groupAll(s: MachineState, env: Env): Out {
  const l = s.loop;
  if (l.s !== 'verdict' || !l.outcome.bundle || l.outcome.group) return same(s);
  return resend(s, l, { actionId: 'auto', amount: null, group: true }, env);
}

function resend(
  s: MachineState,
  l: Extract<MachineState['loop'], { s: 'verdict' }>,
  draft: Draft,
  env: Env,
): Out {
  const key = env.id();
  const now = env.now;
  return out(
    {
      ...s,
      ignore: settleShown(s.ignore, now),
      loop: {
        s: 'applying',
        input: l.input,
        card: l.card,
        draft,
        key,
        since: now,
        slow: false,
        next: l.next,
      },
      lastActivity: now,
    },
    [{ c: 'act', key, input: l.input, draft }],
  );
}

export const arm = (s: MachineState, ev: Of<'arm'>, env: Env): Out =>
  out({
    ...s,
    armed: { actionId: ev.actionId, amount: ev.amount, sticky: ev.sticky },
    lastActivity: env.now,
  });

export const disarm = (s: MachineState, env: Env): Out =>
  out({ ...s, armed: null, lastActivity: env.now });

export function undo(s: MachineState, ev: Of<'undo'>, env: Env): Out {
  const key = env.id();
  // With an approval in flight the PIN sheet stays up, so a wrong PIN can show its note on it.
  const undo = {
    scanId: ev.scanId,
    key,
    since: env.now,
    ...(ev.approval ? { pin: {} } : {}),
  };
  return out({ ...s, undo, lastActivity: env.now }, [
    { c: 'undo', key, scanId: ev.scanId, ...(ev.approval ? { approval: ev.approval } : {}) },
  ]);
}

/** The sheet was closed: the undo is dropped and the session is left as it was. */
export function undoCancel(s: MachineState): Out {
  if (!s.undo?.pin) return same(s);
  return out({ ...s, undo: null }, [
    { c: 'announce', text: "Couldn't undo. Try again.", polite: false },
  ]);
}

export function undone(s: MachineState, ev: Of<'undone'>, env: Env): Out {
  if (s.undo?.key !== ev.key) return same(s);
  const scanId = s.undo.scanId;
  const recent = s.recent.map((r) =>
    r.scanId === scanId
      ? { ...r, undoable: false, outcome: { ...r.outcome, action: ev.outcome.action } }
      : r,
  );
  const l = s.loop;
  const loop =
    l.s === 'member' && l.band?.scanId === scanId
      ? { ...l, band: ev.outcome }
      : l.s === 'verdict' && l.outcome.scanId === scanId
        ? {
            ...l,
            outcome: { ...ev.outcome, display: l.outcome.display },
            since: env.now,
            closeAt: env.now + 1200,
          }
        : l;
  const cmds: Cmd[] = [
    { c: 'sound', tone: 'undo' },
    { c: 'beat', beat: 'rewind' },
    { c: 'announce', text: 'Undone', polite: true },
  ];
  const row = recentRow(ev.outcome, env.now);
  return out(
    {
      ...s,
      undo: null,
      recent:
        row && !recent.some((r) => r.scanId === scanId) ? [row, ...recent].slice(0, 20) : recent,
      loop,
      counts: ev.outcome.counts.asOf >= (s.counts?.asOf ?? 0) ? ev.outcome.counts : s.counts,
    },
    cmds,
  );
}

/** "Another pass was scanned": Switch checks the held code, Keep editing drops it. */
export function switchHeld(s: MachineState, env: Env): Out {
  const l = s.loop;
  if ((l.s !== 'member' && l.s !== 'reviewing') || !l.held) return same(s);
  return begin({ ...s, loop: { ...l, held: null } }, l.held, env);
}
export function keepHeld(s: MachineState): Out {
  const l = s.loop;
  if ((l.s !== 'member' && l.s !== 'reviewing') || !l.held) return same(s);
  return out({ ...s, loop: { ...l, held: null } });
}
