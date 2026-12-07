import type { z } from 'zod';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanNoticeSchema } from '../../../shared/contracts/status.ts';
import { noticeChipLabel, noticeMore } from '../../../shared/copy/notices.ts';
import { typeOf } from '../../../shared/scan-roles.ts';
import { IMPACT_ICON } from '../../ui/notice-timeline.tsx';

export type ScanNotice = z.infer<typeof ScanNoticeSchema>;

const RANK: Record<ScanNotice['impact'], number> = { outage: 3, degraded: 2, notice: 1 };

/** Most serious first, then the most recently updated. */
export function sortNotices(notices: readonly ScanNotice[]): ScanNotice[] {
  return [...notices].sort((a, b) => RANK[b.impact] - RANK[a.impact] || b.updatedAt - a.updatedAt);
}

/** Staff-facing devices show notices: Scanner, Operator and Monitor. A Kiosk or Customer screen never does. */
export function showsNotices(session: ScanSession): boolean {
  const scanner = session.scanner;
  if (!scanner) return false;
  const type = scanner.type ?? typeOf(scanner.deviceRole, undefined);
  return type === 'scanner' || type === 'operator' || type === 'monitor';
}

/**
 * The capsule's notice chip: the most serious open note, impact icon and tone, title cut short,
 * `+N` for the rest. Silent: no sound, no haptics, no dismiss.
 */
export function NoticeChip({
  notices,
  hidden,
  onOpen,
}: {
  notices: readonly ScanNotice[] | undefined;
  /** A verdict or card is up, a panel is open, or the device is offline: kept in layout, not shown. */
  hidden: boolean;
  onOpen: () => void;
}) {
  if (!notices || notices.length === 0) return null;
  const [top] = sortNotices(notices);
  if (!top) return null;
  const Icon = IMPACT_ICON[top.impact];
  const more = notices.length - 1;
  return (
    <button
      type="button"
      className="scan-chip scan-notice-chip"
      data-tone={top.impact === 'outage' ? 'red' : top.impact === 'degraded' ? 'amber' : undefined}
      data-impact={top.impact}
      data-testid="notice-chip"
      aria-haspopup="dialog"
      aria-label={noticeChipLabel(top.impact, top.title, more)}
      // Covered, the chip keeps its width so the capsule does not shift with every verdict.
      {...(hidden ? { 'aria-hidden': true, tabIndex: -1, style: { visibility: 'hidden' } } : {})}
      onClick={onOpen}
    >
      <Icon aria-hidden size={14} />
      <span className="scan-notice-title">{top.title}</span>
      {more > 0 ? <span>{noticeMore(more)}</span> : null}
    </button>
  );
}
