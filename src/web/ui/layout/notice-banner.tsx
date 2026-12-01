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
import { useOrgTimeZone } from '../../admin/settings/use-org-time-zone.ts';
import {
  claimOutageAlert,
  type OrgNotice,
  pickBanner,
  useDismissNotice,
  useOrgNotices,
} from '../../lib/notices.ts';
import { useAdminScope } from '../../lib/org-filter.tsx';
import { Banner, type BannerTone } from '../banner.tsx';
import { Button } from '../button.tsx';
import { IconButton } from '../icon-button.tsx';
import { noticeStamp } from '../notice-timeline.tsx';

// The sheet and its timeline load when someone opens it (bundle budget).
const Sheet = lazy(() => import('./notice-sheet.tsx'));

function toneOf(n: OrgNotice): BannerTone {
  return n.resolvedAt !== null ? 'incident-resolved' : `incident-${n.impact}`;
}

/** The slot above the console: one platform notice for the organization in scope, else nothing. */
export function NoticeBanner() {
  const scope = useAdminScope();
  const orgId = scope?.kind === 'org' ? scope.orgId : undefined;
  if (!orgId) return null;
  return <OrgBanner orgId={orgId} />;
}

function OrgBanner({ orgId }: { orgId: string }) {
  const notices = useOrgNotices(orgId).data;
  const timeZone = useOrgTimeZone(orgId);
  const dismiss = useDismissNotice(orgId);
  const [sheet, setSheet] = useState(false);
  const pick = notices ? pickBanner(notices, Date.now()) : null;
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
                onClick={() => dismiss.mutate(notice)}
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
      {sheetNode}
    </>
  );
}
