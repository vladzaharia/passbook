import { NOTICE_COPY, NOTICE_IMPACT, NOTICE_STATUS } from '../../../shared/copy/notices.ts';
import { IMPACT_ICON, noticeStamp } from '../../ui/notice-timeline.tsx';
import { type ScanNotice, sortNotices } from './notice-chip.tsx';
import { SheetFrame } from './sheet-frame.tsx';

/** Every open note that affects scanning: title, latest update, status and time on the org's clock. */
export function NoticeSheet({
  notices,
  timeZone,
  onClose,
  now = Date.now(),
}: {
  notices: readonly ScanNotice[];
  timeZone: string;
  onClose: () => void;
  now?: number;
}) {
  return (
    <SheetFrame
      label={NOTICE_COPY.title}
      onClose={onClose}
      tray
      header={<h2 className="scan-notice-head">{NOTICE_COPY.title}</h2>}
    >
      <ul className="scan-notice-list" data-testid="notice-sheet">
        {sortNotices(notices).map((n) => {
          const Icon = IMPACT_ICON[n.impact];
          return (
            <li key={n.id} className="scan-notice-row" data-impact={n.impact}>
              <Icon aria-hidden size={18} />
              <div>
                <p className="scan-notice-row-title">{n.title}</p>
                <p className="scan-notice-row-meta">
                  {NOTICE_IMPACT[n.impact]} · {NOTICE_STATUS[n.status]} ·{' '}
                  {noticeStamp(n.updatedAt, timeZone, now)}
                </p>
                {n.body ? <p className="scan-notice-row-body">{n.body}</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
    </SheetFrame>
  );
}
