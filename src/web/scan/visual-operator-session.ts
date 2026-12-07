/** The staff role and photo rights each state needs, for the visual gallery. */
import type { ScanSession } from '../../shared/contracts/scan-session.ts';

const ID = '01900000-0000-7000-8000-000000000001';

/** Everything is Desk, a manager's PIN aside; the badge case is signed in with a rolling badge. */
export function recordSession(base: ScanSession, scenario: string): ScanSession {
  const scanner = base.scanner;
  if (!scanner) return base;
  const settings = { ...scanner.settings, staffSignIn: true };
  const assurance =
    scenario === 'badge'
      ? { assurance: { level: 'medium', via: { factor: 'rolling', pin: null } } }
      : {};
  return {
    ...base,
    help: { available: true },
    staff: { id: ID, name: 'Theo B.', role: 'desk', ...assurance },
    staffList: [{ id: '01900000-0000-7000-8000-0000000000b2', name: 'Ana R.', role: 'manager' }],
    scanner: { ...scanner, settings },
  } as ScanSession;
}
