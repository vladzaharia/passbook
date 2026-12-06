/** Badge sign-in in the visual gallery (`?visual=1&surface=staff&by=badge…`). */
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../shared/copy/scan-badges.ts';
import type { ScanApi } from './api/scan-api.ts';
import { sessionFixture } from './boot/session.test-support.ts';
import { StaffSignIn } from './boot/staff-sign-in.tsx';
import type { BadgeSignInState } from './boot/use-badge-sign-in.ts';

const never = () => new Promise<never>(() => undefined);
const api = { badgeSignIn: never, badgePin: never, staffSignIn: never } as unknown as ScanApi;

const signed = (base: ScanSession): ScanSession => ({
  ...base,
  state: 'ready',
  staff: {
    id: 'a',
    name: 'Dana Door',
    role: 'door',
    assurance: { level: 'high', via: { factor: 'rolling', pin: 'personal' } },
  },
});

const CASES: Record<
  string,
  (base: ScanSession) => Partial<BadgeSignInState> & { offline?: boolean; hold?: boolean }
> = {
  badge: () => ({}),
  'badge-high': () => ({}),
  'badge-listen': () => ({ view: 'listen' }),
  'badge-checking': () => ({ view: 'listen', step: 'checking' }),
  'badge-pin': () => ({ view: 'pin', step: 'pin', until: Date.now() + 42_000 }),
  'badge-wrong': () => ({
    view: 'listen',
    line: { tone: 'bad', text: COPY.wrongPin },
  }),
  'badge-used': () => ({ view: 'listen', line: { tone: 'warn', text: COPY.codeUsed } }),
  'badge-offline': () => ({ offline: true }),
  'badge-signed': (base) => ({ view: 'signed', signed: signed(base) }),
  'badge-refused': () => ({ view: 'refused', line: { tone: 'bad', text: COPY.cantSignIn } }),
  'badge-locked': () => ({ view: 'locked', lockUntil: Date.now() + 45_000 }),
  'badge-top': () => ({}),
};

export const isBadgeVisual = (by: string) => by in CASES;

export function BadgeVisual({ by }: { by: string }) {
  const level = by === 'badge-high' ? 'high' : by === 'badge-top' ? 'top' : 'medium';
  const base = sessionFixture({
    state: 'staff_required',
    branding: { accent: '#0f766e', logo: null },
    badges: true,
    levels: { signIn: level, approve: 'high', access: 'medium' },
    staffList: [{ id: 'a', name: 'Dana Door', role: 'door' }],
  }) as ScanSession;
  // The gallery has no camera; hold the view instead of falling back to Name and PIN.
  const initial = { hold: true, ...((CASES[by] ?? CASES.badge)?.(base) ?? {}) };
  return <StaffSignIn session={base} api={api} refetch={async () => undefined} initial={initial} />;
}
