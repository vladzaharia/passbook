import { entriesOf, type Step, startsFlow, tick, toHome } from './reduce.ts';
import { approvesOf, onApprove } from './reduce-approve.ts';
import { onStaff, onStaffRead } from './reduce-badge.ts';
import { reduceManager } from './reduce-manager.ts';
import { reduceProfile } from './reduce-profile.ts';
import { onFail, onView, to } from './reduce-view.ts';
import { reduceWalkin, walkInOpen } from './reduce-walkin.ts';
import { KIOSK_TIMING } from './timing.ts';
import type { KioskEffect, KioskEvent, KioskHelpView, KioskScreen, KioskState } from './types.ts';

type Ev<K extends KioskEvent['type']> = Extract<KioskEvent, { type: K }>;

const raise = (s: KioskState, e: Ev<'open'> & { to: 'help' | 'admit' }): Step => {
  const topic = e.to === 'help' ? 'kiosk_help' : 'kiosk_admit';
  const base = {
    s: 'help',
    topic,
    requestId: null,
    onTheWay: false,
    since: e.now,
    admit: null,
  } as const;
  if (!s.net.online) return to(s, { ...base, phase: 'unstaffed' });
  return to(s, { ...base, phase: 'raising' }, [
    { t: 'helpRaise', epoch: s.epoch, topic, ...(e.to === 'admit' ? { scanId: e.scanId } : {}) },
  ]);
};

function onOpen(s: KioskState, e: Ev<'open'>): Step {
  const en = entriesOf(s);
  const shown =
    e.to === 'lookup' ? en.findMe : e.to === 'code' ? en.code : e.to === 'walkin' && en.walkIn;
  if (shown && !s.net.online)
    return to(s, {
      s: 'view',
      view: { screen: 'see_desk' },
      since: e.now,
      picked: [],
      via: 'offline',
    });
  switch (e.to) {
    case 'lookup':
      if (!en.findMe || (e.direction === 'out' && !en.leaving)) return { state: s, effects: [] };
      return to(s, {
        s: 'lookup',
        kind: e.kind,
        direction: e.direction ?? null,
        value: '',
        busy: false,
        missed: false,
      });
    case 'code':
      return en.code
        ? to(s, { s: 'code', value: '', busy: false, failed: false })
        : { state: s, effects: [] };
    case 'walkin':
      return en.walkIn ? walkInOpen(s) : { state: s, effects: [] };
    case 'help':
      return raise(s, e);
    case 'admit':
      return s.net.online ? raise(s, e) : { state: s, effects: [] };
    case 'staff':
      return to(s, {
        s: 'staff',
        ...(e.privateReview ? { privateReview: true as const } : {}),
        phase: 'pin',
        busy: false,
        refusals: 0,
        error: null,
        who: null,
        challenge: null,
        touchedAt: e.now,
      });
  }
}

/** A help view for the request on screen. An approved admit redeems only while its waiting screen is up (K-D18). */
function onHelpView(s: KioskState, e: Ev<'helpView'>): Step {
  const sc = s.screen;
  if (e.epoch !== s.epoch || sc.s !== 'help' || sc.requestId !== e.view.id)
    return { state: s, effects: [] };
  const v: KioskHelpView = e.view;
  if (v.state === 'approved' && sc.topic === 'kiosk_admit') {
    if (!v.handle) return { state: s, effects: [] };
    return to(s, { s: 'checking', source: 'confirm', since: e.now, visible: false }, [
      { t: 'confirm', epoch: s.epoch, handles: [v.handle], requestId: v.id },
    ]);
  }
  if (v.state === 'open' || v.state === 'claimed')
    // Sticky: a poll never un-promises help the raise said was coming.
    return to(s, { ...sc, phase: 'waiting', onTheWay: sc.onTheWay || v.onTheWay });
  // Denied, expired, cancelled, handled: nothing left to wait for. The request is over, so no cancel.
  return toHome({ ...s, screen: { ...sc, requestId: null } }, e.now);
}

/** Pure: `(state, event) -> state and effects`. Time arrives only on `event.now`. */
export function reduce(state: KioskState, e: KioskEvent): Step {
  if (e.type === 'tick') return tick(state, e.now);
  const s: KioskState = { ...state, now: e.now };
  const sc = s.screen;
  const visit = reduceProfile(s, e) ?? reduceManager(s, e);
  if (visit) return visit;
  switch (e.type) {
    case 'config':
      return { state: { ...s, config: e.config }, effects: [] };
    case 'net': {
      if (e.online === s.net.online) return { state: s, effects: [] };
      return { state: { ...s, net: { online: e.online, since: e.now } }, effects: [] };
    }
    case 'roster':
      return { state: { ...s, rosterQualifies: e.qualifies }, effects: [] };
    case 'halt': {
      if (e.halt === s.halt) return { state: s, effects: [] };
      const t = { ...s, halt: e.halt, lastRefusal: e.halt === 'paused' ? null : s.lastRefusal };
      return !e.halt || sc.s === 'staff' ? { state: t, effects: [] } : toHome(t, e.now);
    }
    case 'view':
      return onView(s, e);
    case 'fail':
      return onFail(s, e);
    case 'helpRaised': {
      // The screen moved on while the request was in flight: it must not stay open on the hub.
      if (e.epoch !== s.epoch || sc.s !== 'help' || sc.phase !== 'raising')
        return { state: s, effects: [{ t: 'helpCancel', id: e.view.id }] };
      return to(s, { ...sc, phase: 'waiting', requestId: e.view.id, onTheWay: e.view.onTheWay });
    }
    case 'helpView':
      return onHelpView(s, e);
    case 'helpFailed':
      return e.epoch === s.epoch && sc.s === 'help' && sc.phase === 'raising'
        ? to(s, { ...sc, phase: 'unstaffed' })
        : { state: s, effects: [] };
    case 'approvePin':
    case 'approveAdmit':
    case 'approveFail':
      return onApprove(s, e);
    case 'staffPin':
    case 'staffIn':
    case 'staffFail':
    case 'staffChallenge':
      return onStaff(s, e);
    case 'opened':
      return sc.s === 'view' && sc.view.handoff && sc.view.handoff.id === e.id
        ? { state: { ...s, screen: { s: 'opened', since: e.now } }, effects: [] }
        : { state: s, effects: [] };
    default:
      return reduceInput(s, e);
  }
}

/** Everything a guest does. Each counts as input, so it restarts the idle clock. */
function reduceInput(base: KioskState, e: KioskEvent): Step {
  // Only a new guest flow ends the chance to admit the last refusal; going home, help and touches do not.
  const approves = e.type === 'scan' ? approvesOf(base, e.now) : null;
  const s: KioskState = {
    ...base,
    ...(startsFlow(e) && !approves ? { lastRefusal: null, lastRefusalId: null } : {}),
    idle: { lastInputAt: e.now, warning: false },
  };
  const sc = s.screen;
  const keep = { state: base, effects: [] as KioskEffect[] };
  switch (e.type) {
    case 'touch':
      if (sc.s === 'staff' || sc.s === 'approve') return to(s, { ...sc, touchedAt: e.now });
      return sc.s === 'home' || sc.s === 'checking' ? keep : { state: s, effects: [] };
    case 'done':
      return sc.s === 'home' ? keep : toHome(s, e.now);
    case 'scan': {
      if (sc.s === 'staff') return onStaffRead(s, sc, e);
      // The sheet reads nothing, unless its grant went stale: then a new badge read starts again.
      if (sc.s === 'approve' && !approves) return keep;
      if (s.halt === 'paused' || !s.config?.entries.pass) return keep;
      if (sc.s === 'walkin' && sc.sending) return keep;
      const { state: home, effects } = toHome(s, e.now);
      const checking: KioskScreen = { s: 'checking', source: 'pass', since: e.now, visible: false };
      if (!s.net.online) {
        if (!s.rosterQualifies)
          return {
            state: {
              ...home,
              screen: {
                s: 'view',
                view: { screen: 'see_desk' },
                since: e.now,
                picked: [],
                via: 'offline',
              },
            },
            effects,
          };
        return {
          state: { ...home, screen: { ...checking, source: 'offline' } },
          effects: [
            ...effects,
            { t: 'offlineScan', epoch: home.epoch, code: e.code, method: e.method },
          ],
        };
      }
      return {
        state: {
          ...home,
          screen:
            s.config.mode === 'test' &&
            e.method !== 'nfc' &&
            !approves &&
            s.config.direction === 'in'
              ? { s: 'profile', step: 'checking', until: e.now + KIOSK_TIMING.CHECK_TIMEOUT }
              : checking,
        },
        effects: [
          ...effects,
          {
            t: 'scan',
            epoch: home.epoch,
            code: e.code,
            method: e.method,
            ...(approves ? { approves } : {}),
          },
        ],
      };
    }
    case 'open': {
      if (s.halt && e.to !== 'staff' && e.to !== 'help') return keep;
      const { state: home, effects } = toHome(s, e.now);
      const next = onOpen(home, e);
      if (
        e.to === 'help' &&
        sc.s === 'view' &&
        sc.protectedReferral &&
        next.state.screen.s === 'help'
      )
        next.state = { ...next.state, screen: { ...next.state.screen, protectedReferral: true } };
      return { state: next.state, effects: [...effects, ...next.effects] };
    }
    case 'edit':
      if (sc.s === 'lookup' && !sc.busy) return to(s, { ...sc, value: e.value, missed: false });
      if (sc.s === 'code' && !sc.busy) return to(s, { ...sc, value: e.value, failed: false });
      return { state: s, effects: [] };
    case 'lookupGo':
      if (sc.s !== 'lookup' || sc.busy || !sc.value.trim()) return keep;
      return to(s, { ...sc, value: '', busy: true, missed: false }, [
        { t: 'lookup', epoch: s.epoch, kind: sc.kind, value: sc.value, direction: sc.direction },
      ]);
    case 'codeGo':
      if (sc.s !== 'code' || sc.busy || !sc.value.trim()) return keep;
      return to(s, { ...sc, value: '', busy: true, failed: false }, [
        { t: 'code', epoch: s.epoch, code: sc.value },
      ]);
    case 'pick': {
      if (sc.s !== 'view' || !sc.view.rows?.some((r) => r.handle === e.handle)) return keep;
      const has = sc.picked.includes(e.handle);
      const room = sc.view.screen === 'partial' ? (sc.view.room ?? 1) : 1;
      const picked = has
        ? sc.picked.filter((h) => h !== e.handle)
        : room === 1
          ? [e.handle]
          : sc.picked.length < room
            ? [...sc.picked, e.handle]
            : sc.picked;
      return to(s, { ...sc, picked });
    }
    case 'confirm':
      if (sc.s !== 'view' || sc.picked.length === 0) return keep;
      return to(s, { s: 'checking', source: 'confirm', since: e.now, visible: false }, [
        { t: 'confirm', epoch: s.epoch, handles: sc.picked },
      ]);
    case 'walkInEdit':
    case 'walkInSign':
    case 'walkInMinor':
    case 'walkInNext':
    case 'walkInBack':
    case 'walkInJump':
    case 'walkInHost':
    case 'hostsFound':
    case 'walkInGo':
      return reduceWalkin(s, e);
    default:
      return keep;
  }
}
