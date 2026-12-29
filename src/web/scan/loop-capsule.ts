import type { ReactNode } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { capsuleStateOf } from './loop-screen.tsx';
import type { ShownDirection } from './machine/direction-view.ts';
import type { ScanState } from './machine/types.ts';
import type { CapsuleState } from './ui/capsule.tsx';
import { inLook } from './ui/look-view.ts';
import { modeLabel } from './ui/mode-label.ts';

/** The capsule's props for a paired device. `direction` is the handheld's, when it is off the cycle. */
export function capsuleOf({
  session,
  logoUrl,
  menu,
  s,
  auto,
  direction,
  keying = false,
  compact = false,
  chips,
  onTitle,
}: {
  session: ScanSession;
  logoUrl: string | null | undefined;
  menu: ReactNode;
  s: ScanState;
  auto: boolean;
  direction: { value: ShownDirection; onCycle?: unknown } | null | undefined;
  /** A key job is on screen: the capsule says so until it ends. */
  keying?: boolean;
  compact?: boolean;
  chips: ReactNode;
  onTitle: () => void;
}) {
  const scanner = session.scanner;
  const state: CapsuleState = keying
    ? 'keying'
    : capsuleStateOf(s.online, s.loop.s, s.started || auto);
  return {
    logoUrl,
    orgName: scanner?.orgName ?? session.admin?.orgs[0]?.name ?? '',
    name: scanner?.name ?? 'Scan as admin',
    staff: session.staff?.name,
    mode: modeLabel(session),
    ...(direction && !direction.onCycle ? { direction: SCAN_COPY.direction[direction.value] } : {}),
    look: inLook(s),
    state,
    compact,
    menu,
    onTitle,
    chips,
  };
}
