import type { ScannerAuth } from '../../platform/auth.ts';
import type { ScannerRow } from './repo-device.ts';

/** The credential still describes the scanner row it names: same org, mode, kind and role, bearer only for a terminal. */
export const rowMatchesAuth = (row: ScannerRow | null | undefined, auth: ScannerAuth): boolean =>
  !!row &&
  row.id === auth.scannerId &&
  row.orgId === auth.orgId &&
  row.mode === auth.mode &&
  row.kind === auth.scannerKind &&
  row.deviceRole === auth.deviceRole &&
  (auth.transport === 'bearer') === (row.kind === 'terminal');
