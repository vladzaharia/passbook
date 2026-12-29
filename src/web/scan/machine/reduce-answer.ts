/** Answers, failures, late answers and unsure expiry (AC 3.4). */
import { CODE128_SINGLE_READ } from '../camera/single-read.ts';
import { SCAN_TIMING } from '../timing.ts';
import { bundleCmd, leadOf, wantsPeek } from './bundle-peek.ts';
import type { PinNote } from './fail.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out, same } from './internal.ts';
import { localOutcome } from './outcome.ts';
import { reviewTagCheck } from './party-input.ts';
import { announcementFor } from './present.ts';
import { begin, doorDraft } from './reduce-read.ts';
import type { Cmd, Draft, FailCode, ScanEvent, ScanOutcome, Unsure } from './types.ts';
import { enterVerdict, raiseCard, recentRow, tuckCard, withRow } from './verdict.ts';

type Answer = Extract<ScanEvent, { type: 'answer' }>;
type Fail = Extract<ScanEvent, { type: 'fail' }>;

const without = (s: MachineState, key: string): MachineState => ({
  ...s,
  unsure: s.unsure.filter((u) => u.key !== key),
});

/** The desk's member card opened. */
function enterMember(s: MachineState, ev: Answer, env: Env): Out {
  const { now } = env;
  const l = s.loop;
  if (l.s !== 'checking' || !ev.outcome.card) return fail(s, failOf(ev.key, 'server'), env);
  const card = ev.outcome.card;
  const raised = raiseCard(s, 'panel', l.input.id, now);
  const cmds: Cmd[] = [];
  if (s.camera === 'live' && !s.pausedReason) cmds.push({ c: 'camera', op: 'resume' });
  cmds.push(...raised.cmds, { c: 'beat', beat: 'look' });
  cmds.push({ c: 'announce', text: card.title, polite: true });
  const opened: MachineState = {
    ...s,
    ...raised.patch,
    loop: {
      s: 'member',
      ...(ev.outcome.partyReady ? { partyReady: true as const } : {}),
      ...(ev.outcome.kind === 'heads_up' &&
      (ev.outcome.tag?.assurance === 'basic' || ev.outcome.tag?.assurance === 'secure')
        ? { partyTagCheck: ev.outcome.tag.assurance }
        : {}),
      // A party is pinned by its approval. Its review needs the original tap.
      input:
        l.input.tag && ev.outcome.tag && !ev.outcome.partyReady
          ? { ...l.input, passId: card.passId }
          : l.input,
      card,
      since: now,
      band: null,
      picker: null,
      held: s.pipe ? l.next : null,
      locked: false,
      key: l.key,
    },
    counts: ev.outcome.counts.asOf >= (s.counts?.asOf ?? 0) ? ev.outcome.counts : s.counts,
    lastActivity: now,
  };
  // A pipelined request is behind this card: the parked read waits for it too.
  if (s.pipe || !l.next) return out(opened, cmds);
  const next = begin(opened, l.next, env);
  return out(next.state, [...cmds, ...next.cmds]);
}

const withoutApproval = ({ approval: _pin, ...draft }: Draft): Draft => draft;

const asDraft = (d: Draft | 'auto'): Draft =>
  d === 'auto' ? { actionId: 'auto', amount: null } : d;

const failOf = (key: string, error: FailCode): Fail => ({ type: 'fail', key, error });

/** A single-read Code 128 the server does not know waits for a confirming read before red. */
const holdsUnknown = (s: MachineState, l: MachineState['loop'], o: ScanOutcome): boolean =>
  CODE128_SINGLE_READ &&
  l.s === 'checking' &&
  !l.next &&
  !s.pipe &&
  l.input.method === 'camera' &&
  l.input.format === 'code128' &&
  o.kind === 'refused' &&
  o.reason === 'not_found';

/** `sent` is the draft a pipelined request went out with; a plain answer reads the live one. */
export function answer(s: MachineState, ev: Answer, env: Env, sent?: Draft | 'auto'): Out {
  const l = s.loop;
  if ((l.s !== 'checking' && l.s !== 'applying') || l.key !== ev.key) return late(s, ev, env);
  const dropped = s.unsure.some((u) => u.key === ev.key);
  const base = dropped ? without(s, ev.key) : s;
  const drop: Cmd[] = dropped ? [{ c: 'unsure.drop', key: ev.key }] : [];
  const tagCheck = !sent && !ev.replay && reviewTagCheck(s, ev.outcome);
  if ((ev.outcome.kind === 'ready' && l.s === 'checking') || tagCheck) {
    const m = enterMember(base, ev, env);
    return out(m.state, [...drop, ...m.cmds]);
  }
  if (holdsUnknown(s, l, ev.outcome))
    return out(
      {
        ...base,
        loop: { s: 'ready', since: env.now, hint: 0 },
        unknownWait: { input: l.input, outcome: ev.outcome, key: ev.key, at: env.now },
      },
      [
        ...drop,
        ...(s.camera === 'live' && !s.pausedReason ? [{ c: 'camera', op: 'resume' } as Cmd] : []),
      ],
    );
  const v = enterVerdict(
    base,
    {
      input: l.input,
      card: l.s === 'applying' ? l.card : null,
      outcome: l.s === 'applying' && l.draft.group ? leadOf(s, ev.outcome) : ev.outcome,
      resumeCamera: l.s === 'checking',
      next: l.next,
      // The Manager's PIN is spent: the draft a later approval re-sends never holds one.
      ...(l.s === 'applying' ? { draft: withoutApproval(l.draft) } : {}),
      // A PIN went with this request (`retry` is the hold it came from): a manager approved.
      ...(l.s === 'applying' && l.retry ? { approved: true } : {}),
      // A door's read that needs a Manager: the PIN re-sends the draft the read went with.
      ...(l.s === 'checking' &&
      ev.outcome.reason === 'needs_approval' &&
      (s.posture === 'door' || s.armed !== null)
        ? { draft: asDraft(sent ?? doorDraft(s)) }
        : {}),
    },
    env,
  );
  const peek =
    wantsPeek(v.state, ev.outcome) && ev.outcome.scanId
      ? [bundleCmd({ c: 'bundle', key: env.id(), scanId: ev.outcome.scanId, input: l.input })]
      : [];
  // The verdict outlives its short hold while the bundle is on its way (a new read still replaces it at once).
  const vl = v.state.loop;
  const held =
    peek.length > 0 && vl.s === 'verdict' && vl.closeAt !== null
      ? {
          ...v.state,
          loop: { ...vl, closeAt: Math.max(vl.closeAt, env.now + SCAN_TIMING.PEEK_HOLD) },
        }
      : v.state;
  return out(held, [...drop, ...v.cmds, ...peek]);
}

function block(s: MachineState, kind: NonNullable<MachineState['block']>, env: Env): Out {
  const tuck = tuckCard(s, env.now);
  const cmds: Cmd[] = [{ c: 'beat', beat: 'cut' }, ...tuck.cmds];
  if (kind !== 'staff') cmds.push({ c: 'camera', op: 'stop' }, { c: 'wake', op: 'release' });
  return out(
    {
      ...s,
      ...tuck.patch,
      block: kind,
      pipe: null,
      loop: { s: 'ready', since: env.now, hint: 0 },
      undo: null,
    },
    cmds,
  );
}

export function fail(s: MachineState, ev: Fail, env: Env): Out {
  const { now } = env;
  if (ev.error === 'revoked' || ev.error === 'suspended' || ev.error === 'signed_out')
    return block(s, ev.error, env);
  if (ev.error === 'staff_required') return block(s, 'staff', env);
  if (s.undo?.key === ev.key && s.undo.pin !== undefined) {
    const note: PinNote | undefined =
      ev.error === 'pin_invalid'
        ? { triesLeft: ev.triesLeft ?? 0 }
        : ev.error === 'pin_locked'
          ? {
              locked: true,
              ...(ev.retryAfterMs !== undefined ? { retryAfterMs: ev.retryAfterMs } : {}),
            }
          : undefined;
    if (note) return out({ ...s, undo: { ...s.undo, pin: { note } } }, []);
  }
  if (ev.error === 'pin_required' && s.undo?.key === ev.key)
    return out({ ...s, undo: { ...s.undo, pin: {} } }, []);
  if (s.undo?.key === ev.key)
    return out({ ...s, undo: null }, [
      { c: 'announce', text: "Couldn't undo. Try again.", polite: false },
    ]);
  const l = s.loop;
  if ((l.s !== 'checking' && l.s !== 'applying') || l.key !== ev.key) return same(s);
  if (ev.error === 'pin_invalid' || ev.error === 'pin_locked') return pinRefused(s, l, ev, env);
  // A PIN that got no answer is never an offline read: the guest is not let in on a PIN nobody checked.
  if (l.s === 'applying' && l.retry && (ev.error === 'network' || ev.error === 'timeout'))
    return pinRefused(s, l, ev, env);
  const act = l.s === 'applying' || s.posture === 'door' || s.armed !== null;
  let outcome: ScanOutcome;
  let state = s;
  const cmds: Cmd[] = [];
  if (ev.error === 'network' || ev.error === 'timeout') {
    if (!ev.privateVisit && act && s.offline.mode !== 'stop' && l.input.code !== undefined) {
      // The request may have reached the server: the queued read keeps its key, so it replays, not repeats.
      return out(s, [{ c: 'offline.decide', key: l.key, input: l.input }]);
    }
    if (act) {
      const entry: Unsure = {
        key: l.key,
        sig: l.input.sig,
        ...(l.input.passId ? { passId: l.input.passId } : {}),
        draft: l.s === 'applying' ? l.draft : asDraft(doorDraft(s)),
        at: now,
        state: 'retrying',
      };
      if (!s.unsure.some((u) => u.key === l.key)) {
        state = { ...s, unsure: [...s.unsure, entry] };
        cmds.push({ c: 'unsure.keep', entry });
      }
      outcome = localOutcome('system', 'unconfirmed', s.counts);
    } else outcome = localOutcome('system', ev.error, s.counts);
  } else if (ev.error === 'rate_limited') {
    outcome = localOutcome('system', 'rate_limited', s.counts, {
      retryAfterMs: ev.retryAfterMs ?? SCAN_TIMING.OK_HOLD,
    });
  } else if (ev.error === 'forbidden') {
    outcome = localOutcome('refused', 'forbidden', s.counts);
  } else {
    outcome = localOutcome(
      'system',
      'server',
      s.counts,
      ev.requestId ? { requestId: ev.requestId } : {},
    );
  }
  const v = enterVerdict(
    state,
    {
      input: l.input,
      card: l.s === 'applying' ? l.card : null,
      outcome,
      resumeCamera: l.s === 'checking',
      next: l.next,
      key: l.key,
    },
    env,
  );
  return out(v.state, [...cmds, ...v.cmds]);
}

/** The Manager's PIN was refused: the same `needs_approval` card, asking again with the tries left. */
function pinRefused(s: MachineState, l: MachineState['loop'], ev: Fail, env: Env): Out {
  if (l.s !== 'applying' || !l.retry) {
    const { triesLeft: _left, ...rest } = ev;
    return fail(s, { ...rest, error: 'server' }, env);
  }
  const v = enterVerdict(
    s,
    {
      input: l.input,
      card: l.card,
      outcome: l.retry,
      inPlace: true,
      next: l.next,
      draft: withoutApproval(l.draft),
      pin:
        ev.error === 'pin_locked'
          ? {
              locked: true,
              ...(ev.retryAfterMs !== undefined ? { retryAfterMs: ev.retryAfterMs } : {}),
            }
          : ev.error === 'pin_invalid'
            ? { triesLeft: ev.triesLeft ?? 0 }
            : { unreachable: true },
    },
    env,
  );
  return out(v.state, v.cmds);
}

/** An answer to a request the screen has moved on from: an unsure retry that landed. */
function late(s: MachineState, ev: Answer, env: Env): Out {
  const entry = s.unsure.find((u) => u.key === ev.key);
  if (!entry) return same(s);
  const { now } = env;
  const base = without(s, ev.key);
  const drop: Cmd = { c: 'unsure.drop', key: ev.key };
  const l = base.loop;
  // A verdict or card of a newer request for the same pass is not this answer's to replace.
  const shown = (l.s === 'verdict' || l.s === 'member') && l.key === ev.key;
  if (shown && l.s === 'verdict') {
    const v = enterVerdict(
      base,
      {
        input: l.input,
        card: l.card,
        outcome: ev.outcome,
        inPlace: true,
        next: l.next,
        replaceRecentAt: entry.at,
        key: ev.key,
      },
      env,
    );
    return out(v.state, [drop, ...v.cmds]);
  }
  const row = recentRow(ev.outcome, now);
  const recent = withRow(base.recent, row, entry.at);
  const counts =
    ev.outcome.counts.asOf >= (base.counts?.asOf ?? 0) ? ev.outcome.counts : base.counts;
  const loop = shown && l.s === 'member' ? { ...l, band: ev.outcome, locked: false } : base.loop;
  return out({ ...base, recent, counts, loop }, [
    drop,
    { c: 'announce', text: announcementFor(ev.outcome) ?? '', polite: true },
  ]);
}

/** The unsure window ended: the row, and an open card for that pass, say so. */
export function expireUnsure(s: MachineState, key: string): Out {
  const entry = s.unsure.find((u) => u.key === key);
  if (!entry) return same(s);
  const still = localOutcome('system', 'still_unconfirmed', s.counts);
  const row = recentRow(still, entry.at);
  const l = s.loop;
  let loop = l;
  if (l.s === 'member' && l.key === key) loop = { ...l, band: still, locked: true };
  else if (l.s === 'verdict' && l.key === key && l.outcome.reason === 'unconfirmed')
    loop = { ...l, outcome: still };
  return out({
    ...s,
    unsure: s.unsure.map((u) => (u.key === key ? { ...u, state: 'expired' as const } : u)),
    recent: withRow(s.recent, row, entry.at),
    loop,
  });
}
