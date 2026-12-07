/**
 * Look up (identify) in the machine. A read in this mode asks `/identify` and shows the record; it
 * never reaches the act path. Only "Check in now" does, and it goes out with the identify's id.
 * Nothing here reads a clock or makes an id except through `env`.
 */
import type { IdentifyVia } from '../../../shared/contracts/scan-identify.ts';
import type { ScanInput } from '../input/types.ts';
import {
  asIdentifyCmd,
  FRESH_IDENTIFY,
  type IdentifyAccess,
  type IdentifyCmd,
  type IdentifyEvent,
  type IdentifyState,
  type LookView,
  modeOf,
  type ScanMode,
} from './identify-state.ts';
import type { Env, MachineState, Out } from './internal.ts';
import { out, same } from './internal.ts';
import { fail } from './reduce-answer.ts';
import { dismiss } from './reduce-door.ts';
import type { Cmd } from './types.ts';

const st = (s: MachineState): IdentifyState => s.identify ?? FRESH_IDENTIFY;
const put = (s: MachineState, patch: Partial<IdentifyState>): MachineState => ({
  ...s,
  identify: { ...st(s), ...patch },
});
const cmd = (c: IdentifyCmd): Cmd => asIdentifyCmd(c);
const BLOCKING = new Set(['revoked', 'suspended', 'signed_out', 'staff_required']);

/** Where a mode starts when nothing was chosen: the server's `start`, only when allowed. */
const startOf = (access: IdentifyAccess | null): ScanMode =>
  access?.allowed && access.start === 'identify' ? 'identify' : 'check_in';

export const viaOf = (input: ScanInput): IdentifyVia =>
  input.method === 'manual' && input.passId ? 'lookup' : 'scan';

/** A read while in Look up mode. */
export function identifyRead(s: MachineState, input: ScanInput, env: Env): Out {
  if (s.block) return same(s);
  const { now } = env;
  const view = st(s).view;
  if ((view?.s === 'checking' || view?.s === 'record') && view.input.sig === input.sig)
    return same(s);
  const base: MachineState = {
    ...s,
    overlay: s.overlay === 'lookup' || s.overlay === 'camera' ? null : s.overlay,
    lastActivity: now,
  };
  const show = (v: LookView, cmds: Cmd[] = []): Out => out(put(base, { view: v }), cmds);
  if (input.local)
    return show({
      s: 'record',
      key: input.id,
      input,
      since: now,
      result: { id: input.id, at: now, outcome: 'not_found' },
    });
  if (!s.online) {
    // The roster knows status, never a name; a picked card has no code to look up.
    if (s.offline.mode !== 'stop' && input.code !== undefined && !input.tag)
      return show({ s: 'checking', key: input.id, input, via: viaOf(input), since: now }, [
        cmd({ c: 'identify.look', key: input.id, input }),
      ]);
    return show({ s: 'failed', input, reason: 'network', since: now });
  }
  return show({ s: 'checking', key: input.id, input, via: viaOf(input), since: now }, [
    cmd({ c: 'identify', key: input.id, input, via: viaOf(input) }),
  ]);
}

/** A mode switch closes whatever result is open and drops the armed action. */
function setMode(s: MachineState, mode: ScanMode, env: Env): Out {
  const id = st(s);
  if (mode === id.mode) return same(s);
  if (mode === 'identify' && !id.access?.allowed) return same(s);
  const l = s.loop;
  // A request still out would answer into the wrong mode: the switch waits for the verdict.
  if (l.s === 'checking' || l.s === 'applying' || s.pipe) return same(s);
  // A parked next read must not start in the other mode.
  const parked: MachineState =
    l.s === 'verdict'
      ? { ...s, loop: { ...l, next: null } }
      : l.s === 'member' || l.s === 'reviewing'
        ? { ...s, loop: { ...l, held: null } }
        : s;
  const closed =
    l.s === 'verdict' || (l.s === 'member' && !l.picker) ? dismiss(parked, env) : same(parked);
  const state = put(
    { ...closed.state, armed: mode === 'identify' ? null : closed.state.armed },
    { mode, view: null, dropped: false },
  );
  return out(state, [
    ...closed.cmds,
    cmd({ c: 'identify.persist', mode }),
    { c: 'sound', tone: 'mode' },
  ]);
}

/** Back to the start mode: sign-out, a staff switch or a device-type switch. No timer. */
export function resetIdentify(s: MachineState): Out {
  const id = st(s);
  if (!s.identify) return same(s);
  const mode = startOf(id.access);
  // The access goes too: the next session read is a fresh start and loads the stored mode.
  return out(put(s, { mode, access: null, view: null, dropped: false }), [
    cmd({ c: 'identify.persist', mode: null }),
  ]);
}

function access(s: MachineState, ev: Extract<IdentifyEvent, { type: 'identify.access' }>): Out {
  const prev = st(s);
  const allowed = ev.access?.allowed === true;
  const fresh = !prev.access?.allowed;
  if (!allowed) {
    const lost = prev.mode === 'identify';
    return out(put(s, { access: ev.access, mode: 'check_in', view: null, dropped: lost }), [
      ...(lost
        ? [
            cmd({ c: 'identify.persist', mode: null }),
            { c: 'announce', text: 'Look up is off.', polite: true } as const,
          ]
        : []),
    ]);
  }
  // The device's remembered mode wins over the server's start; a later session read keeps the live one.
  const mode = fresh ? (ev.stored ?? startOf(ev.access)) : prev.mode;
  return out(put(s, { access: ev.access, mode, dropped: false, view: fresh ? null : prev.view }));
}

/** "Check in now": the act for one pass of the open record, sent with the identify's id. */
function checkIn(
  s: MachineState,
  ev: Extract<IdentifyEvent, { type: 'identify.checkin' }>,
  env: Env,
): Out {
  const view = st(s).view;
  if (modeOf(s) !== 'identify' || s.loop.s !== 'ready' || s.block) return same(s);
  const key = env.id();
  const { now } = env;
  if (view?.s === 'offline') {
    // The same queued read a door scan makes, marked as from Look up.
    return out(
      {
        ...put(s, { view: null }),
        loop: { s: 'checking', input: view.input, key, since: now, slow: false, next: null },
        lastActivity: now,
      },
      [{ c: 'offline.decide', key, input: view.input, origin: 'identify' }],
    );
  }
  if (view?.s !== 'record' || view.result.outcome !== 'identified') return same(s);
  const pass = view.result.record?.passes.find((p) => p.passId === ev.passId);
  if (!pass || pass.actions[0]?.allowed === false) return same(s);
  const input: ScanInput = {
    id: key,
    at: now,
    method: 'manual',
    passId: ev.passId,
    sig: `p:${ev.passId}`,
  };
  return out(
    {
      ...put(s, { view: null }),
      loop: { s: 'checking', input, key, since: now, slow: false, next: null },
      lastActivity: now,
    },
    [cmd({ c: 'identify.checkin', key, passId: ev.passId, identifyId: view.result.id })],
  );
}

export function identifyEvent(s: MachineState, ev: IdentifyEvent, env: Env): Out {
  const view = st(s).view;
  switch (ev.type) {
    case 'identify.access':
      return access(s, ev);
    case 'identify.mode':
      return setMode(s, ev.mode, env);
    case 'identify.reset':
      return resetIdentify(s);
    case 'identify.close':
      return view ? out(put(s, { view: null })) : same(s);
    case 'identified': {
      // A late answer for a read the staff member already closed is dropped.
      if (view?.s !== 'checking' || view.key !== ev.key) return same(s);
      return out(
        put(s, {
          view: { s: 'record', key: ev.key, input: view.input, result: ev.result, since: env.now },
        }),
        [{ c: 'sound', tone: ev.result.outcome === 'identified' ? 'identify' : 'refused' }],
      );
    }
    case 'identify.looked': {
      if (view?.s !== 'checking' || view.key !== ev.key) return same(s);
      return out(
        put(s, { view: { s: 'offline', input: view.input, look: ev.look, since: env.now } }),
        [{ c: 'sound', tone: ev.look.listed ? 'identify' : 'refused' }],
      );
    }
    case 'identify.failed': {
      if (ev.code === 'IDENTIFY_NOT_ALLOWED' || ev.code === 'IDENTIFY_DEVICE')
        return out(
          put(s, {
            access: { allowed: false, start: 'check_in' },
            mode: 'check_in',
            view: null,
            dropped: true,
          }),
          [
            cmd({ c: 'identify.persist', mode: null }),
            { c: 'announce', text: 'Look up is off.', polite: true },
          ],
        );
      if (view?.s !== 'checking' || view.key !== ev.key) return same(s);
      if (BLOCKING.has(ev.error))
        return fail(s, { type: 'fail', key: ev.key, error: ev.error }, env);
      // No answer from the server: the roster's status read stands in, as for a door scan.
      if (
        (ev.error === 'network' || ev.error === 'timeout') &&
        s.offline.mode !== 'stop' &&
        view.input.code !== undefined &&
        !view.input.tag
      )
        return out(s, [cmd({ c: 'identify.look', key: ev.key, input: view.input })]);
      return out(
        put(s, {
          view: {
            s: 'failed',
            input: view.input,
            reason: ev.error,
            since: env.now,
            ...(ev.retryAfterMs !== undefined ? { retryAfterMs: ev.retryAfterMs } : {}),
          },
        }),
      );
    }
    case 'identify.checkin':
      return checkIn(s, ev, env);
  }
}

/** A block (revoked, signed out, who's scanning) resets the mode to its start. */
export function resetOnBlock(prev: MachineState, next: Out): Out {
  if (!next.state.block || next.state.block === prev.block || !next.state.identify) return next;
  const r = resetIdentify(next.state);
  return { state: r.state, cmds: [...next.cmds, ...r.cmds] };
}
