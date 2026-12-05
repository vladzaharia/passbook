import { IdCard } from 'lucide-react';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { Button, QueryFailed, Sheet, SheetContent, Skeleton } from '@/web/ui/index.ts';
import { useNow } from '@/web/ui/rel-time.tsx';
import { StaffIdentity } from '@/web/ui/staff-identity.tsx';
import { StateView } from '@/web/ui/state-view.tsx';
import { presenceOf } from '../staff-derive.ts';
import type { ScanStaff } from '../staff-dialogs.tsx';
import { linkIcon, linkPart } from '../staff-link.tsx';
import { BadgeActionRow } from './badge-action-row.tsx';
import { useBadgeActions } from './badge-actions.tsx';
import { type StaffBadge, useStaffBadges } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { useBadgePolicy } from './badge-policy.ts';
import { BadgeSummary } from './badge-summary.tsx';

/** One person's staff badge: the card, onboarding track, sign-in, overrides and the actions. */
export function BadgePanel({
  orgId,
  staff,
  canManage,
  canLink,
  onClose,
  onChanged,
}: {
  orgId: string;
  staff: ScanStaff;
  /** `scanning:manage`: resend and unlink. Without it the panel only reads. */
  canManage: boolean;
  /** `org:manage`: link, new code and dismiss. */
  canLink: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const scope = useOrgScope();
  const org = scope.membership?.orgName ?? '';
  const timeZone = useOrgTimeZone(orgId);
  const badges = useStaffBadges(orgId, staff.id);
  const policy = useBadgePolicy(orgId);
  const now = useNow();
  const actions = useBadgeActions({
    orgId,
    staffId: staff.id,
    name: staff.name,
    org,
    timeZone,
    onChanged,
  });
  const items = badges.data?.items.filter((b) => b.endedAt === null) ?? [];
  const [only] = items;
  const row = (badge: StaffBadge) => (
    <BadgeActionRow badge={badge} actions={actions} canManage={canManage} canLink={canLink} />
  );
  return (
    <>
      <Sheet open onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          title={staff.name}
          size="md"
          onCloseAutoFocus={(e) => {
            const row = document.querySelector<HTMLElement>(`[data-staff-id="${staff.id}"]`);
            if (row) {
              e.preventDefault();
              row.focus();
            }
          }}
          header={
            <StaffIdentity
              big
              name={staff.name}
              role={staff.role}
              presence={presenceOf(staff, now)}
              nameAfter={linkIcon(staff)}
              meta={linkPart(staff)}
            />
          }
          footer={
            items.length === 1 && only ? (
              row(only)
            ) : canLink && items.length === 0 && badges.isSuccess ? (
              <Button iconStart={<IdCard aria-hidden />} onClick={actions.link}>
                {C.linkBadge}
              </Button>
            ) : undefined
          }
        >
          <div className="wl-bpanel">
            {badges.isPending ? (
              <Skeleton className="h-48" />
            ) : badges.isError ? (
              <QueryFailed
                compact
                subject={C.badge}
                error={badges.error}
                onRetry={() => badges.refetch()}
              />
            ) : items.length === 0 ? (
              <StateView size="inline" state="empty" art="people" title={C.noBadge} />
            ) : (
              items.map((badge) => (
                <section
                  key={badge.id}
                  aria-label={badge.templateName ?? C.badgeTitle}
                  className="wl-bsec"
                >
                  <BadgeSummary
                    badge={badge}
                    org={org}
                    staff={staff}
                    policy={policy}
                    now={now}
                    zone={timeZone}
                  />
                  {items.length > 1 ? row(badge) : null}
                </section>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
      {actions.dialogs}
    </>
  );
}
