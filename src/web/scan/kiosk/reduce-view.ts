import type { KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { HOME, type Step } from './reduce.ts';
import { approveScreenOf, refusalAfter } from './reduce-approve.ts';
import { KIOSK_TIMING as T } from './timing.ts';
import type { KioskEffect, KioskEvent, KioskScreen, KioskState } from './types.ts';

type Ev<K extends KioskEvent['type']> = Extract<KioskEvent, { type: K }>;

/** Leaving a staff screen that holds, or is getting, a server sign-in always ends it. */
const leavesStaff = (from: KioskScreen, next: KioskScreen): boolean =>
  from.s === 'staff' && (from.phase === 'menu' || from.busy) && next.s !== 'staff';

export const to = (state: KioskState, screen: KioskScreen, effects: KioskEffect[] = []): Step => ({
  state: { ...state, screen },
  effects: leavesStaff(state.screen, screen) ? [...effects, { t: 'staffSignOut' }] : effects,
});

/** Server answers that mean "nobody found", so three of them lock find me. */
const isMiss = (view: KioskView): boolean =>
  view.screen === 'see_desk' ||
  view.screen === 'locked' ||
  (view.screen === 'choose' && (view.rows?.length ?? 0) === 0);

export function onView(s: KioskState, e: Ev<'view'>): Step {
  if (e.epoch !== s.epoch) return { state: s, effects: [] };
  const counts = e.source === 'lookup' || e.source === 'code';
  let lock = s.lock;
  if (counts) {
    const misses = isMiss(e.view) ? lock.misses + 1 : 0;
    lock =
      misses >= T.LOOKUP_MISSES
        ? { misses, until: e.now + T.LOOKUP_LOCK }
        : { misses, until: lock.until };
  }
  const hostSearches = e.source === 'walkin' ? 0 : s.hostSearches;
  const next = {
    ...s,
    lock,
    ...refusalAfter(s, e),
    hostSearches,
    halt: s.halt === 'closed' ? null : s.halt,
  };
  if (e.view.screen === 'paused' || e.view.screen === 'closed')
    return { state: { ...next, halt: e.view.screen, screen: HOME }, effects: [] };
  const sc = s.screen;
  if (e.view.screen === 'staff_approve') return to(next, approveScreenOf(s, e.view, e.now));
  // A real miss shows the panel's own "couldn't find you" with an empty form, whatever missed; the lock that this miss engaged is the paused screen instead (flows 3.5, 3.6).
  if (counts && isMiss(e.view) && e.view.screen !== 'locked' && lock.until === s.lock.until) {
    if (sc.s === 'lookup') return to(next, { ...sc, value: '', busy: false, missed: true });
    if (sc.s === 'code') return to(next, { ...sc, value: '', busy: false, failed: true });
  }
  const view: KioskView = counts && lock.until !== s.lock.until ? { screen: 'locked' } : e.view;
  return to(next, { s: 'view', view, since: e.now, picked: [], via: e.source });
}

export function onFail(s0: KioskState, e: Ev<'fail'>): Step {
  let s = s0;
  if (e.epoch !== s.epoch) return { state: s, effects: [] };
  const sc = s.screen;
  const capped = e.kind === 'rate' && (e.source === 'lookup' || e.source === 'code');
  if (capped)
    s = { ...s, lock: { misses: 0, until: e.now + (e.retryAfterMs ?? T.LOOKUP_CAP_LOCK) } };
  const net = e.kind === 'network' && s.net.online ? { online: false, since: e.now } : s.net;
  // A walk-in that never reached the server keeps its answers: Check in retries under the same key.
  if (e.kind === 'network' && sc.s === 'walkin')
    return to({ ...s, net }, { ...sc, sending: false, failed: true });
  return to(
    { ...s, net },
    {
      s: 'view',
      view: { screen: 'see_desk' },
      since: e.now,
      picked: [],
      via: e.source,
    },
  );
}
