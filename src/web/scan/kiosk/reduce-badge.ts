import type { Step } from './reduce.ts';
import type { KioskEvent, KioskScreen, KioskState } from './types.ts';

type Staff = Extract<KioskScreen, { s: 'staff' }>;

const stay = (s: KioskState, screen: Staff, effects: Step['effects'] = []): Step => ({
  state: { ...s, screen },
  effects,
});

/**
 * A read while the staff pad is up is a badge sign-in, not a pass scan. One at a time, and not while
 * a PIN is being asked for: the read that started it is not resent.
 */
export function onStaffRead(
  s: KioskState,
  sc: Staff,
  e: Extract<KioskEvent, { type: 'scan' }>,
): Step {
  if (sc.phase !== 'pin' || sc.busy || sc.challenge !== null) return { state: s, effects: [] };
  return stay(
    { ...s, idle: { lastInputAt: e.now, warning: false } },
    { ...sc, busy: true, error: null },
    [
      {
        t: 'staffBadge',
        epoch: s.epoch,
        code: e.code,
        method: e.method,
        ...(sc.privateReview ? { privateReview: true as const } : {}),
      },
    ],
  );
}

/** The staff pad's own events: a PIN (or the PIN a badge asked for), the sign-in's answer, a refusal. */
export function onStaff(s: KioskState, e: KioskEvent): Step {
  const sc = s.screen;
  // A sign-in answered after the screen moved on, or the guest wiped it: the server still holds it.
  if (e.type === 'staffIn' && (sc.s !== 'staff' || sc.phase !== 'pin' || e.epoch !== s.epoch))
    return { state: s, effects: [{ t: 'staffSignOut' }] };
  if (sc.s !== 'staff') return { state: s, effects: [] };
  if (e.type === 'staffPin' && sc.phase === 'pin' && !sc.busy)
    return stay(
      { ...s, idle: { lastInputAt: e.now, warning: false } },
      { ...sc, busy: true, error: null },
      [
        {
          t: 'staffSignIn',
          epoch: s.epoch,
          pin: e.pin,
          ...(sc.privateReview ? { privateReview: true as const } : {}),
          ...(sc.challenge ? { challenge: sc.challenge.id } : {}),
        },
      ],
    );
  if (e.type === 'staffIn' && e.epoch === s.epoch)
    return stay(s, {
      ...sc,
      phase: 'menu',
      busy: false,
      who: e.who,
      challenge: null,
      touchedAt: e.now,
    });
  if (e.type === 'staffFail' && e.epoch === s.epoch)
    return stay(s, {
      ...sc,
      busy: false,
      refusals: sc.refusals + 1,
      error: e.error,
      challenge: null,
    });
  if (e.type === 'staffChallenge' && e.epoch === s.epoch)
    return stay(s, {
      ...sc,
      busy: false,
      error: null,
      challenge: { id: e.challenge, expiresAt: e.expiresAt },
    });
  return { state: s, effects: [] };
}
