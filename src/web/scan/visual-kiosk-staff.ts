import { fresh, T0 } from './kiosk/fixtures.test-support.ts';
import type { KioskState } from './kiosk/types.ts';

const staff = (over: Partial<Extract<KioskState['screen'], { s: 'staff' }>> = {}): KioskState => ({
  ...fresh(),
  lastRefusal: T0 - 60_000,
  screen: {
    s: 'staff',
    phase: 'pin',
    busy: false,
    refusals: 0,
    error: null,
    who: null,
    challenge: null,
    touchedAt: T0,
    ...over,
  },
});
const MENU = { phase: 'menu', who: { name: 'Dana', role: 'Desk' } } as const;

/** The staff PIN pad and menu states. */
export const STAFF_CASES: Record<string, () => KioskState> = {
  'staff-pin': () => staff(),
  'staff-pin-bad': () => staff({ refusals: 1, error: 'PIN_INVALID' }),
  'staff-pin-locked': () => staff({ refusals: 3, error: 'KIOSK_PIN_LOCKED' }),
  'staff-menu': () => staff(MENU),
  'staff-menu-paused': () => ({ ...staff(MENU), halt: 'paused' }),
};

type Approval = Extract<KioskState['screen'], { s: 'approve' }>['approval'];
const approve = (approval: Approval): KioskState => ({
  ...fresh(),
  lastRefusal: T0 - 5000,
  lastRefusalId: 'sc1',
  screen: { s: 'approve', approval, busy: false, error: null, refusals: 0, touchedAt: T0 },
});
const GRANT = { grant: 'g1', expiresAt: T0 + 60_000 };

/** The manager's approval sheet: the details, and the PIN pad a Low badge asks for. */
export const APPROVE_CASES: Record<string, () => KioskState> = {
  'approve-details': () =>
    approve({
      ...GRANT,
      staff: { name: 'Jamie K.' },
      guest: { name: 'Sam P.', passType: 'Day pass', reason: 'full' },
    }),
  'approve-pin': () => approve({ ...GRANT, needsPin: true }),
};
