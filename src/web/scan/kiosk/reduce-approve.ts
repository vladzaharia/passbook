import type { KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
import type { Step } from './reduce.ts';
import type { KioskEvent, KioskScreen, KioskState } from './types.ts';

type Approve = Extract<KioskScreen, { s: 'approve' }>;
type Ev<K extends KioskEvent['type']> = Extract<KioskEvent, { type: K }>;

/** The server's code for a grant that is used, expired or no longer the newest refusal. */
export const STALE_CODE = 'BADGE_CHALLENGE_INVALID';

const stay = (s: KioskState, screen: Approve, effects: Step['effects'] = []): Step => ({
  state: { ...s, screen },
  effects,
});

/**
 * The refused scan a read now would approve: only from see-desk (or a sheet whose grant went stale),
 * for a refusal of this device's own scan, inside the server's window. Anywhere else a read is a plain scan.
 */
export function approvesOf(s: KioskState, now: number): string | null {
  const sc = s.screen;
  const here =
    (sc.s === 'view' && sc.via === 'pass' && sc.view.screen === 'see_desk') ||
    (sc.s === 'approve' && sc.error === STALE_CODE);
  if (!here || !s.net.online || s.lastRefusal === null || s.lastRefusalId === null) return null;
  return now - s.lastRefusal < LAST_REFUSAL_FRESH_MS ? s.lastRefusalId : null;
}

/** What a server answer does to the refusal on file. A badge read changes none: its refusal stays the newest scan. */
export function refusalAfter(
  s: KioskState,
  e: Ev<'view'>,
): Pick<KioskState, 'lastRefusal' | 'lastRefusalId'> {
  const v = e.view;
  if (
    v.screen === 'staff_approve' ||
    (e.source === 'pass' && v.screen === 'see_desk' && v.staffNote)
  )
    return { lastRefusal: s.lastRefusal, lastRefusalId: s.lastRefusalId };
  // A refusal no override lifts is not offered to staff; a server that does not say offers it as before.
  if (e.source === 'pass' && v.screen === 'see_desk' && v.overridable !== false)
    return { lastRefusal: e.now, lastRefusalId: e.scanId ?? null };
  return { lastRefusal: null, lastRefusalId: null };
}

/** The review sheet from a `staff_approve` answer; a view without its `approval` is the plain desk screen. */
export function approveScreenOf(s: KioskState, view: KioskView, now: number): KioskScreen {
  const sc = s.screen;
  if (!view.approval)
    return { s: 'view', view: { screen: 'see_desk' }, since: now, picked: [], via: 'pass' };
  return {
    s: 'approve',
    approval: view.approval,
    busy: false,
    error: null,
    refusals: sc.s === 'approve' ? sc.refusals : 0,
    touchedAt: now,
  };
}

/** The sheet's own events: the PIN a Low badge asked for, the admit tap, a failed call. */
export function onApprove(s: KioskState, e: KioskEvent): Step {
  const sc = s.screen;
  if (sc.s !== 'approve') return { state: s, effects: [] };
  const idle = { lastInputAt: e.now, warning: false };
  if (e.type === 'approvePin' && sc.approval.needsPin && !sc.busy && sc.error !== STALE_CODE)
    return stay({ ...s, idle }, { ...sc, busy: true, error: null, touchedAt: e.now }, [
      { t: 'approvePin', epoch: s.epoch, grant: sc.approval.grant, pin: e.pin },
    ]);
  if (
    e.type === 'approveAdmit' &&
    sc.approval.guest &&
    !sc.approval.needsPin &&
    !sc.busy &&
    sc.error !== STALE_CODE
  )
    return stay({ ...s, idle }, { ...sc, busy: true, error: null, touchedAt: e.now }, [
      { t: 'approve', epoch: s.epoch, grant: sc.approval.grant },
    ]);
  if (e.type === 'approveFail' && e.epoch === s.epoch)
    return stay(s, {
      ...sc,
      busy: false,
      error: e.error,
      refusals: e.error === STALE_CODE ? sc.refusals : sc.refusals + 1,
    });
  return { state: s, effects: [] };
}
