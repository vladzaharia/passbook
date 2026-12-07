import { useRouterState } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import {
  NOTICE_COPY,
  NOTICE_IMPACT,
  NOTICE_STATUS,
  noticeMore,
  noticeResolved,
  noticeUpdated,
} from '@/shared/copy/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { cn } from '../../lib/cn.ts';
import { canAccessAdminPath } from '../../lib/guards.ts';
import { prefersReducedMotion } from '../../lib/motion.ts';
import {
  claimOutageAlert,
  type OrgNotice,
  pickBanner,
  useDismissNotice,
  useOrgNotices,
} from '../../lib/notices.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { useSession } from '../../lib/session.ts';
import { Banner, type BannerTone } from '../banner.tsx';
import { Button } from '../button.tsx';
import { IconButton } from '../icon-button.tsx';
import { noticeStamp } from '../notice-timeline.tsx';

// The sheet and its timeline load when someone opens it (bundle budget).
const Sheet = lazy(() => import('./notice-sheet.tsx'));

function toneOf(n: OrgNotice): BannerTone {
  return n.resolvedAt !== null ? 'incident-resolved' : `incident-${n.impact}`;
}

/**
 * The slot above the console: one platform notice for the organization in scope, else nothing.
 * Nothing is requested until the principal's membership of that organization is confirmed.
 */
export function NoticeBanner() {
  const { orgId, membership, isLoading, isRefreshing } = useOrgScope();
  const { isAdmin } = useSession();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (!orgId || isLoading || isRefreshing || !canAccessAdminPath(pathname, isAdmin, membership)) {
    return null;
  }
  return <OrgBanner orgId={orgId} />;
}

function OrgBanner({ orgId }: { orgId: string }) {
  const notices = useOrgNotices(orgId).data;
  // The org's own zone is a settings read, which pages gate on access; notices use the default.
  const timeZone = DEFAULT_TIME_ZONE;
  const dismiss = useDismissNotice(orgId);
  const [sheet, setSheet] = useState(false);
  // The banner just dismissed, kept on screen while it collapses (unless motion is reduced).
  const [held, setHeld] = useState<{ notice: OrgNotice; more: number } | null>(null);
  const live = notices ? pickBanner(notices, Date.now()) : null;
  const pick = live ?? held;
  const closing = live === null && held !== null;
  const sheetNode = (
    <Suspense fallback={null}>
      {sheet ? (
        <Sheet open={sheet} onOpenChange={setSheet} notices={notices ?? []} timeZone={timeZone} />
      ) : null}
    </Suspense>
  );
  if (!pick) return sheetNode;
  const { notice, more } = pick;
  const resolved = notice.resolvedAt !== null;
  const outage = !resolved && notice.impact === 'outage';
  const meta = resolved
    ? noticeResolved(noticeStamp(notice.resolvedAt ?? 0, timeZone))
    : `${NOTICE_STATUS[notice.status]} · ${noticeUpdated(noticeStamp(notice.updatedAt, timeZone))}`;
  return (
    <>
      <div
        className={cn(
          'grid transition-[grid-template-rows,opacity] duration-(--wl-dur-exit) ease-out motion-reduce:transition-none',
          closing ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
        )}
        onTransitionEnd={(e) => {
          if (closing && e.target === e.currentTarget) setHeld(null);
        }}
      >
        <div key={notice.id} className="min-h-0 overflow-hidden">
          <Banner
            tone={toneOf(notice)}
            // An alert only the first time an outage shows in a session; later it is a status.
            role={outage && claimOutageAlert(notice.id) ? 'alert' : 'status'}
            aria-label={resolved ? undefined : NOTICE_IMPACT[notice.impact]}
            className="mb-4 rounded-lg border"
            action={
              <>
                <Button variant="outline" size="sm" onClick={() => setSheet(true)}>
                  {NOTICE_COPY.view}
                </Button>
                {notice.dismissible && !outage ? (
                  <IconButton
                    label={NOTICE_COPY.dismiss}
                    size="sm"
                    icon={<X aria-hidden />}
                    onClick={() => {
                      if (!prefersReducedMotion() && pick) setHeld(pick);
                      dismiss.mutate(notice);
                    }}
                  />
                ) : null}
              </>
            }
          >
            <b className="inline-block max-w-[14rem] truncate align-bottom font-semibold sm:max-w-[28rem]">
              {notice.title}
            </b>{' '}
            <span className="hidden font-normal sm:inline">{meta}</span>
            {more > 0 ? <b className="ml-1.5 font-semibold">{noticeMore(more)}</b> : null}
          </Banner>
        </div>
      </div>
      {sheetNode}
    </>
  );
}
