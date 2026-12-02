import type { ScanSession } from '../../../shared/contracts/scan-session.ts';

/** Who holds the device and how: a change ends every open sign-in, step-up or override sheet. */
export const sessionKey = (s: ScanSession): string =>
  [s.scanner?.id, s.scanner?.settings.flow, s.principal, s.state, s.staff?.id, s.staff?.role].join(
    '|',
  );
