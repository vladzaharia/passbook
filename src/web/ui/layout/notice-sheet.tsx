import { useState } from 'react';
import {
  NOTICE_AUDIENCE,
  NOTICE_COMPONENT,
  NOTICE_COPY,
  NOTICE_IMPACT,
  NOTICE_STATUS,
  noticeResolved,
} from '@/shared/copy/notices.ts';
import { PHONE, useMediaQuery } from '../../lib/media.ts';
import { type OrgNotice, sheetOrder } from '../../lib/notices.ts';
import { Badge } from '../badge.tsx';
import { Button } from '../button.tsx';
import { IMPACT_ICON, NoticeTimeline, noticeStamp } from '../notice-timeline.tsx';
import { Sheet, SheetContent } from '../sheet.tsx';
import { StateView } from '../state-view.tsx';

const IMPACT_TONE = { notice: 'info', degraded: 'warning', outage: 'danger' } as const;
const STATUS_TONE = {
  investigating: 'warning',
  identified: 'info',
  monitoring: 'info',
  resolved: 'success',
} as const;

function Note({ notice, timeZone, only }: { notice: OrgNotice; timeZone: string; only: boolean }) {
  const resolved = notice.resolvedAt !== null;
  // A resolved note folds to one line unless it is the only one.
  const [open, setOpen] = useState(!resolved || only);
  const Icon = IMPACT_ICON[notice.impact];
  return (
    <section
      aria-label={notice.title}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface-raised p-3.5"
    >
      <div className="flex flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-fg-strong">{notice.title}</h3>
        <div className="flex flex-wrap gap-1.5">
          {resolved ? null : (
            <Badge tone={IMPACT_TONE[notice.impact]}>
              <Icon aria-hidden />
              {NOTICE_IMPACT[notice.impact]}
            </Badge>
          )}
          <Badge tone={STATUS_TONE[notice.status]}>{NOTICE_STATUS[notice.status]}</Badge>
          {notice.component ? <Badge>{NOTICE_COMPONENT[notice.component]}</Badge> : null}
          <Badge>{NOTICE_AUDIENCE[notice.audience]}</Badge>
        </div>
      </div>
      {resolved && !only ? (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-fg-muted">
            {noticeResolved(noticeStamp(notice.resolvedAt ?? 0, timeZone))}
          </span>
          <Button
            variant="link"
            size="sm"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="min-h-0 text-xs"
          >
            {open ? NOTICE_COPY.hideUpdates : NOTICE_COPY.showUpdates}
          </Button>
        </div>
      ) : null}
      {open ? <NoticeTimeline updates={notice.updates} timeZone={timeZone} /> : null}
    </section>
  );
}

export interface NoticeSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  notices: readonly OrgNotice[];
  /** The org's zone. */
  timeZone: string;
}

/** Every note the org may read, with its timeline: a side panel, a bottom sheet on a phone. */
export default function NoticeSheet({ open, onOpenChange, notices, timeZone }: NoticeSheetProps) {
  const phone = useMediaQuery(PHONE);
  const items = sheetOrder(notices);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={phone ? 'bottom' : 'right'} size="md" title={NOTICE_COPY.title}>
        <div className="flex flex-col gap-3 p-4">
          {items.length === 0 ? (
            <StateView size="inline" art="wallet" mood="happy" title={NOTICE_COPY.empty} />
          ) : (
            items.map((n) => (
              <Note key={n.id} notice={n} timeZone={timeZone} only={items.length === 1} />
            ))
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
