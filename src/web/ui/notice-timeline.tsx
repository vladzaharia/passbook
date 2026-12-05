import type { LucideIcon } from 'lucide-react';
import { Info, OctagonX, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { IncidentImpactSchema, IncidentStatusSchema } from '../../shared/contracts/status.ts';
import { NOTICE_COPY, NOTICE_IMPACT, NOTICE_STATUS } from '../../shared/copy/notices.ts';
import { cn } from '../lib/cn.ts';
import { formatDateTimeIn, formatTime, formatZoneAbbr, todayKey } from '../lib/format.ts';

type Impact = z.infer<typeof IncidentImpactSchema>;
type Status = z.infer<typeof IncidentStatusSchema>;

export const IMPACT_ICON: Record<Impact, LucideIcon> = {
  notice: Info,
  degraded: TriangleAlert,
  outage: OctagonX,
};

const DOT: Record<Impact | 'resolved', string> = {
  outage: 'bg-danger',
  degraded: 'bg-warning',
  notice: 'bg-info',
  resolved: 'bg-success',
};

export interface TimelineUpdate {
  id: string;
  status: Status;
  impact: Impact;
  body: string;
  postedAt: number;
  editedAt: number | null;
  /** Who posted it, where the host knows (the console's own page). */
  postedByLabel?: string | null;
}

/** 2:47 PM today, the date and time on any other day, on the clock of `timeZone`. */
export function noticeStamp(ms: number, timeZone: string, now: number = Date.now()): string {
  return todayKey(timeZone, ms) === todayKey(timeZone, now)
    ? formatTime(ms, timeZone)
    : formatDateTimeIn(ms, timeZone);
}

export interface NoticeTimelineProps {
  /** Newest first, as the API sends them. */
  updates: readonly TimelineUpdate[];
  timeZone: string;
  /** A per-update control (Edit) for hosts that author; the console sheet has none. */
  action?: (update: TimelineUpdate) => ReactNode;
  /** Names the zone after each time (PST); the public page has no org zone to imply. */
  zoneLabel?: boolean;
  now?: number;
  className?: string;
}

/**
 * One note's updates, newest first: status, impact, time in the zone given, body. Shared by the
 * console sheet and the Status page; no admin imports, so the scanner and public page can reuse it.
 */
export function NoticeTimeline({
  updates,
  timeZone,
  action,
  zoneLabel,
  now,
  className,
}: NoticeTimelineProps) {
  return (
    <ol aria-label={NOTICE_COPY.updates} className={cn('nt flex flex-col', className)}>
      {updates.map((u, i) => {
        const control = action?.(u);
        return (
          <li
            key={u.id}
            className="nt-item relative grid grid-cols-[1.25rem_1fr] gap-x-2.5 pb-4 last:pb-0"
          >
            {i < updates.length - 1 ? (
              <span
                aria-hidden
                className="nt-line absolute top-[1.125rem] -bottom-0.5 left-[0.5625rem] w-0.5 bg-border"
              />
            ) : null}
            <span aria-hidden className="nt-mark grid size-5 place-items-center">
              <i
                className={cn(
                  'nt-dot size-2.5 rounded-full ring-4 ring-surface-raised',
                  `nt-${u.status === 'resolved' ? 'resolved' : u.impact}`,
                  DOT[u.status === 'resolved' ? 'resolved' : u.impact],
                )}
              />
            </span>
            <div className="nt-head flex min-h-5 flex-wrap items-baseline gap-x-2 text-sm">
              <b className="font-semibold text-fg-strong">{NOTICE_STATUS[u.status]}</b>
              <span className="text-xs text-fg-muted">{NOTICE_IMPACT[u.impact]}</span>
              <time
                dateTime={new Date(u.postedAt).toISOString()}
                className="nt-time ml-auto text-xs whitespace-nowrap text-fg-muted tabular-nums"
              >
                {noticeStamp(u.postedAt, timeZone, now)}
                {zoneLabel ? ` ${formatZoneAbbr(u.postedAt, timeZone)}` : ''}
              </time>
            </div>
            <p className="nt-body col-start-2 mt-0.5 text-sm break-words text-fg">{u.body}</p>
            {u.editedAt !== null || control || u.postedByLabel ? (
              <div className="nt-meta col-start-2 mt-1 flex items-center gap-2 text-xs text-fg-muted">
                {u.postedByLabel ? <span>{u.postedByLabel}</span> : null}
                {u.editedAt !== null ? <span>{NOTICE_COPY.edited}</span> : null}
                {control}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
