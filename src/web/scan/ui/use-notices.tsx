import { useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanState } from '../machine/types.ts';
import { NoticeChip, showsNotices } from './notice-chip.tsx';
import { NoticeSheet } from './notice-sheet.tsx';

/** A verdict tint or a tag card is up: the chip stays out of its way. */
export const noticesCovered = (tint: string | undefined, tagCard: unknown): boolean =>
  (tint ?? 'none') !== 'none' || Boolean(tagCard);

/**
 * The chip for the capsule and the sheet for the layer. Never over a verdict, a card or an open
 * panel, never offline, never on a Kiosk or Customer screen.
 */
export function useNotices(session: ScanSession, s: ScanState, covered: boolean) {
  const [open, setOpen] = useState(false);
  const notices = showsNotices(session) ? (session.notices ?? []) : [];
  const hidden = covered || !s.online || s.card !== null || s.block !== null || Boolean(s.overlay);
  const zone = session.scanner?.timeZone ?? 'America/Los_Angeles';
  return {
    chip: <NoticeChip notices={notices} hidden={hidden && !open} onOpen={() => setOpen(true)} />,
    layer:
      open && notices.length > 0 && s.online ? (
        <NoticeSheet notices={notices} timeZone={zone} onClose={() => setOpen(false)} />
      ) : null,
  };
}
