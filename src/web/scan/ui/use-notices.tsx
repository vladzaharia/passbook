import { useEffect, useState } from 'react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import type { MachineEvent } from '../machine/access-events.ts';
import type { ScanState } from '../machine/types.ts';
import { NoticeChip, showsNotices } from './notice-chip.tsx';
import { NoticeSheet } from './notice-sheet.tsx';

/** A verdict tint or a tag card is up: the chip stays out of its way. */
export const noticesCovered = (tint: string | undefined, tagCard: unknown): boolean =>
  (tint ?? 'none') !== 'none' || Boolean(tagCard);

/** The scanner loop's wiring: the verdict tint and the tag card decide whether the chip is covered. */
export const useLoopNotices = (
  session: ScanSession,
  s: NoticeHold,
  tint: string | undefined,
  tagCard: unknown,
  dispatch: (event: MachineEvent) => void,
) => useNotices(session, s, noticesCovered(tint, tagCard), dispatch);

/** What the chip reads of the machine; a Monitor has none and passes its connection. */
export type NoticeHold = Pick<ScanState, 'online' | 'card' | 'block' | 'overlay'>;

/**
 * The chip for the capsule and the sheet for the layer. Never over a verdict, a card or an open
 * panel, never offline, never on a Kiosk or Customer screen. With a machine, opening the sheet
 * raises its overlay (the scanner holds still) and a scan result, which clears it, closes the sheet.
 */
export function useNotices(
  session: ScanSession,
  s: NoticeHold,
  covered: boolean,
  dispatch?: (event: MachineEvent) => void,
) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (dispatch && s.overlay === null) setOpen(false);
  }, [dispatch, s.overlay]);
  const show = (next: boolean) => {
    setOpen(next);
    dispatch?.({ type: 'overlay', open: next ? 'recent' : null });
  };
  const notices = showsNotices(session) ? (session.notices ?? []) : [];
  const hidden = covered || !s.online || s.card !== null || s.block !== null || Boolean(s.overlay);
  const zone = session.scanner?.timeZone ?? DEFAULT_TIME_ZONE;
  return {
    chip: <NoticeChip notices={notices} hidden={hidden} onOpen={() => show(true)} />,
    layer:
      open && notices.length > 0 && s.online ? (
        <NoticeSheet notices={notices} timeZone={zone} onClose={() => show(false)} />
      ) : null,
  };
}
