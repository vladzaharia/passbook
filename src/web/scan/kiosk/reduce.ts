import type { KioskConfig, KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { KIOSK_TIMING as T } from './timing.ts';
import type { KioskEffect, KioskEvent, KioskScreen, KioskState } from './types.ts';

export interface Step {
  state: KioskState;
  effects: KioskEffect[];
}

export const HOME: KioskScreen = { s: 'home' };

export function initialState(config: KioskConfig | null, now: number): KioskState {
  return {
    config,
    screen: HOME,
    halt: null,
    epoch: 0,
    now,
    idle: { lastInputAt: now, warning: false },
    net: { online: true, since: now },
    lock: { misses: 0, until: null },
    rosterQualifies: false,
    hostSearches: 0,
    lastRefusal: null,
    lastRefusalId: null,
  };
}

/** How long a server answer holds before home; null: it waits for the guest (and idle). */
export function holdOf(view: KioskView): number | null {
  if (view.handoff) return T.HANDOFF_HOLD;
  if (view.screen === 'welcome' || view.screen === 'goodbye') return T.OK_HOLD;
  if (view.screen === 'see_desk' || view.screen === 'locked') return T.REFUSED_HOLD;
  return null;
}

/** What leaving a screen undoes on the server: a handoff, a help request (its admit grant too), a staff sign-in. */
export function cleanupOf(screen: KioskScreen): KioskEffect[] {
  if (screen.s === 'manager')
    return [
      ...('current' in screen ? [{ t: 'managerCancel' as const, current: screen.current }] : []),
      ...(screen.step === 'handoff'
        ? [{ t: 'managerDiscard' as const, challengeId: screen.challenge.challengeId }]
        : 'challengeId' in screen
          ? [{ t: 'managerDiscard' as const, challengeId: screen.challengeId }]
          : []),
      { t: 'staffSignOut' },
    ];
  if (screen.s === 'profile' && screen.step === 'review')
    return [{ t: 'profileCancel', attemptId: screen.request.attemptId }];
  if (screen.s === 'view' && screen.view.handoff)
    return [{ t: 'handoffRevoke', id: screen.view.handoff.id }];
  if (screen.s === 'help' && screen.requestId) return [{ t: 'helpCancel', id: screen.requestId }];
  if (screen.s === 'staff' && (screen.phase === 'menu' || screen.busy))
    return [{ t: 'staffSignOut' }];
  return [];
}

/** The wipe: every guest detail goes with the screen, late answers are dropped, the find-me lock stays. */
export function toHome(state: KioskState, now: number): Step {
  return {
    state: {
      ...state,
      screen: HOME,
      epoch: state.epoch + 1,
      now,
      idle: { lastInputAt: now, warning: false },
    },
    effects: cleanupOf(state.screen),
  };
}

const idleApplies = (screen: KioskScreen): boolean => {
  switch (screen.s) {
    case 'manager':
      return true;
    case 'profile':
      return screen.step === 'review';
    case 'lookup':
    case 'code':
    case 'walkin':
      return true;
    case 'view':
      return screen.via !== 'offline' && holdOf(screen.view) === null;
    case 'help':
      return screen.topic === 'kiosk_admit' || screen.phase === 'unstaffed';
    case 'staff':
      return screen.phase === 'pin';
    default:
      return false;
  }
};

/** Time-driven transitions: idle, holds, the checking delay, the menu lock, the find-me lock. */
export function tick(state: KioskState, now: number): Step {
  let s: KioskState = { ...state, now };
  if (s.lock.until !== null && now >= s.lock.until) s = { ...s, lock: { misses: 0, until: null } };
  const sc = s.screen;
  if (s.halt && sc.s !== 'staff') return { state: s, effects: [] };
  if (sc.s === 'staff' && sc.privateReview && sc.challenge && now >= sc.challenge.expiresAt)
    return toHome(s, now);
  if ((sc.s === 'profile' || sc.s === 'manager') && now >= sc.until) return toHome(s, now);
  if (sc.s === 'checking' && !sc.visible && now - sc.since >= T.CHECKING_DELAY)
    return { state: { ...s, screen: { ...sc, visible: true } }, effects: [] };
  // A hung request: wipe (the epoch moves, so the answer is dropped and the request cancelled) and say see the desk.
  if (sc.s === 'checking' && now - sc.since >= T.CHECK_TIMEOUT) {
    const { state: home, effects } = toHome(s, now);
    return {
      state: {
        ...home,
        screen: {
          s: 'view',
          view: { screen: 'see_desk' },
          since: now,
          picked: [],
          via: sc.source,
        },
      },
      effects,
    };
  }
  if (sc.s === 'view') {
    const hold = holdOf(sc.view);
    if (hold !== null && now - sc.since >= hold) return toHome(s, now);
  }
  if (sc.s === 'opened' && now - sc.since >= T.OPENED_HOLD) return toHome(s, now);
  if (sc.s === 'staff' && sc.phase === 'menu' && now - sc.touchedAt >= T.MENU_LOCK)
    return toHome(s, now);
  // The review sheet never outlives the sheet's own idle limit, whatever the sheet itself does.
  if (sc.s === 'approve' && now - sc.touchedAt >= T.MENU_LOCK) return toHome(s, now);
  if (s.config && idleApplies(sc)) {
    const idle = now - s.idle.lastInputAt;
    if (idle >= s.config.idle.resetS * 1000) return toHome({ ...s, hostSearches: 0 }, now);
    if (!s.idle.warning && idle >= s.config.idle.warnS * 1000)
      s = { ...s, idle: { ...s.idle, warning: true } };
  }
  return { state: s, effects: [] };
}

/** When the next time-driven change is due, or null when none is. */
export function nextDeadline(state: KioskState): number | null {
  const at: number[] = [];
  const { screen: sc, config, now } = state;
  if (state.lock.until !== null) at.push(state.lock.until);
  if (!state.net.online && now < state.net.since + T.OFFLINE_AFTER)
    at.push(state.net.since + T.OFFLINE_AFTER);
  if (!state.halt || sc.s === 'staff') {
    if (sc.s === 'staff' && sc.privateReview && sc.challenge) at.push(sc.challenge.expiresAt);
    if (sc.s === 'profile' || sc.s === 'manager') at.push(sc.until);
    if (sc.s === 'checking' && !sc.visible) at.push(sc.since + T.CHECKING_DELAY);
    if (sc.s === 'checking') at.push(sc.since + T.CHECK_TIMEOUT);
    if (sc.s === 'view') {
      const hold = holdOf(sc.view);
      if (hold !== null) at.push(sc.since + hold);
    }
    if (sc.s === 'opened') at.push(sc.since + T.OPENED_HOLD);
    if (sc.s === 'staff' && sc.phase === 'menu') at.push(sc.touchedAt + T.MENU_LOCK);
    if (sc.s === 'approve') at.push(sc.touchedAt + T.MENU_LOCK);
    if (config && idleApplies(sc)) {
      if (!state.idle.warning) at.push(state.idle.lastInputAt + config.idle.warnS * 1000);
      // The warning counts down on `state.now`, so it needs a tick each second.
      else at.push(now + 1000);
      at.push(state.idle.lastInputAt + config.idle.resetS * 1000);
    }
  }
  return at.length > 0 ? Math.min(...at) : null;
}

/** Entries the guest may use now: the offline set hides everything that needs the server. */
export function entriesOf(state: KioskState): {
  pass: boolean;
  findMe: boolean;
  code: boolean;
  walkIn: boolean;
  leaving: boolean;
  hostPicker: boolean;
} {
  const e = state.config?.entries;
  if (!e)
    return {
      pass: false,
      findMe: false,
      code: false,
      walkIn: false,
      leaving: false,
      hostPicker: false,
    };
  // A blip shorter than OFFLINE_AFTER keeps the entries; a tap on one says see the desk.
  const on = !offlineDesk(state);
  const locked = state.lock.until !== null;
  return {
    pass: e.pass,
    findMe: on && e.findMe && !locked,
    code: on && e.code,
    walkIn: on && e.walkIn,
    leaving: on && e.leaving,
    hostPicker: on && Boolean(state.config?.hostPicker),
  };
}

/** Offline long enough that the attract screen says to see the desk. */
export const offlineDesk = (state: KioskState): boolean =>
  !state.net.online && state.now - state.net.since >= T.OFFLINE_AFTER;

/** The screen the heartbeat reports: the server's view, a halt, or `home` for every other state. */
export function heartbeatScreen(state: KioskState): KioskView['screen'] | 'home' {
  if (state.halt) return state.halt === 'suspended' ? 'closed' : state.halt;
  if (state.screen.s === 'approve') return 'staff_approve';
  return state.screen.s === 'view' ? state.screen.view.screen : 'home';
}

/** A new guest flow starts: the refusal before it is no longer the latest. */
export const startsFlow = (e: KioskEvent): boolean =>
  e.type === 'scan' ||
  e.type === 'lookupGo' ||
  e.type === 'codeGo' ||
  e.type === 'confirm' ||
  e.type === 'walkInGo' ||
  (e.type === 'open' && (e.to === 'lookup' || e.to === 'code' || e.to === 'walkin'));
