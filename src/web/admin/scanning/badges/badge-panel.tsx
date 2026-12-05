import {
  CircleAlert,
  IdCard,
  KeyRound,
  Mail,
  ScanLine,
  ShieldCheck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { BadgeStateChip } from '@/web/ui/badge-state-chip.tsx';
import {
  Button,
  QueryFailed,
  Sheet,
  SheetContent,
  Skeleton,
  TestBadge,
  Timeline,
  type TimelineItem,
} from '@/web/ui/index.ts';
import { useNow } from '@/web/ui/rel-time.tsx';
import { StateView } from '@/web/ui/state-view.tsx';
import type { ScanStaff } from '../staff-dialogs.tsx';
import { useBadgeActions } from './badge-actions.tsx';
import { type StaffBadge, useStaffBadges } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C, orgTime } from './badge-copy.ts';
import { useBadgePolicy } from './badge-level-column.tsx';
import { BadgeSummary } from './badge-summary.tsx';

type Tone = TimelineItem['tone'];

/** The onboarding steps, each with its time in the org zone, or "Not yet". */
export function badgeSteps(badge: StaffBadge, timeZone: string): TimelineItem[] {
  const o = badge.onboarding;
  if (!o) return [];
  const at = (ms: number | null) => (ms === null ? C.notYet : orgTime(ms, timeZone));
  const step = (
    id: string,
    title: string,
    ms: number | null,
    icon: TimelineItem['icon'],
    tone: Tone,
    description?: string,
  ): TimelineItem => ({
    id,
    title,
    time: at(ms),
    icon,
    tone: ms === null ? 'neutral' : tone,
    ...(description ? { description } : {}),
  });
  const wallet = o.wallet.devices > 0;
  const items = [
    step(
      'invited',
      C.invited,
      o.invitedAt,
      Mail,
      'info',
      o.inviteCount > 1 ? C.invites(o.inviteCount) : undefined,
    ),
    step('claimed', BADGE_SETUP_COPY.claimed, o.claimedAt, UserCheck, 'neutral'),
    step('pin', C.pinSet, o.pinSetAt, KeyRound, 'accent'),
    {
      id: 'wallet',
      title: C.inWallet,
      time: wallet ? C.devices(o.wallet.devices) : C.notYet,
      icon: Wallet,
      tone: (wallet ? 'success' : 'neutral') as Tone,
      ...(o.wallet.takeovers > 0 ? { description: C.takeovers(o.wallet.takeovers) } : {}),
    },
    step('first', BADGE_SETUP_COPY.firstSignIn, o.firstSignInAt, ScanLine, 'success'),
  ];
  if (o.review)
    items.push({
      id: 'review',
      title: C.notMe,
      time: '',
      icon: CircleAlert,
      tone: 'danger',
    });
  return items;
}

/** One person's staff badge: onboarding steps and the actions on it. */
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
  const timeZone = useOrgTimeZone(orgId);
  const badges = useStaffBadges(orgId, staff.id);
  const policy = useBadgePolicy(orgId);
  const now = useNow();
  const actions = useBadgeActions({
    orgId,
    staffId: staff.id,
    name: staff.name,
    org: scope.membership?.orgName ?? '',
    timeZone,
    onChanged,
  });
  const items = badges.data?.items.filter((b) => b.endedAt === null) ?? [];
  return (
    <>
      <Sheet open onOpenChange={(open) => !open && onClose()}>
        <SheetContent
          title={staff.name}
          size="md"
          footer={
            canLink && items.length === 0 && badges.isSuccess ? (
              <Button iconStart={<IdCard aria-hidden />} onClick={actions.link}>
                {C.linkBadge}
              </Button>
            ) : undefined
          }
        >
          <div className="grid gap-6 p-4">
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
                <BadgeSection
                  key={badge.id}
                  badge={badge}
                  summary={
                    <BadgeSummary
                      badge={badge}
                      staff={staff}
                      policy={policy}
                      now={now}
                      zone={timeZone}
                    />
                  }
                  timeZone={timeZone}
                  canManage={canManage}
                  canLink={canLink}
                  actions={actions}
                />
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
      {actions.dialogs}
    </>
  );
}

function BadgeSection({
  badge,
  summary,
  timeZone,
  canManage,
  canLink,
  actions,
}: {
  badge: StaffBadge;
  summary: React.ReactNode;
  timeZone: string;
  canManage: boolean;
  canLink: boolean;
  actions: ReturnType<typeof useBadgeActions>;
}) {
  const state = badge.onboarding?.state;
  const expired = state === 'code_expired';
  return (
    <section aria-label={badge.templateName ?? C.badgeTitle} className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto min-w-0 truncate font-semibold text-fg-strong">
          {badge.templateName ?? C.badgeTitle}
        </h3>
        {badge.mode === 'test' ? <TestBadge /> : null}
        <BadgeStateChip state={state} />
      </div>
      {summary}
      <Timeline items={badgeSteps(badge, timeZone)} />
      <div className="flex flex-wrap gap-2">
        {canLink && badge.onboarding?.pinSetAt ? (
          <Button
            variant="secondary"
            iconStart={<ShieldCheck aria-hidden />}
            onClick={() => actions.resetPin(badge)}
          >
            {C.resetPin}
          </Button>
        ) : null}
        {canLink ? (
          <Button
            variant={expired ? 'primary' : 'secondary'}
            loading={actions.busy === `code:${badge.id}`}
            onClick={() => void actions.newCode(badge)}
          >
            {BADGE_SETUP_COPY.newCode}
          </Button>
        ) : null}
        {canManage && state !== 'ready' && !expired ? (
          <Button
            variant="secondary"
            loading={actions.busy === `invite:${badge.id}`}
            onClick={() => void actions.invite(badge)}
          >
            {BADGE_SETUP_COPY.resendInvite}
          </Button>
        ) : null}
        {canLink && badge.onboarding?.review ? (
          <Button variant="secondary" onClick={() => actions.dismiss(badge)}>
            {BADGE_SETUP_COPY.dismissReview}
          </Button>
        ) : null}
        {canManage ? (
          <Button variant="ghost" className="text-danger" onClick={() => actions.unlink(badge)}>
            {C.unlink}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
