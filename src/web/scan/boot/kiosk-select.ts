import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';

/** A paired device whose role is kiosk runs the kiosk app, not the staff scanner or the live screen. */
export const isKioskDevice = (session: Pick<ScanSession, 'scanner'>): boolean =>
  isKioskRole(session.scanner?.deviceRole);
