import { ShieldCheck } from 'lucide-react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Button } from '@/web/ui/index.ts';
import type { useBadgeActions } from './badge-actions.tsx';
import type { StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';

/** The actions on one badge; each shows only with the permission it needs. */
export function BadgeActionRow({
  badge,
  actions,
  canManage,
  canLink,
}: {
  badge: StaffBadge;
  actions: ReturnType<typeof useBadgeActions>;
  canManage: boolean;
  canLink: boolean;
}) {
  const state = badge.onboarding?.state;
  const expired = state === 'code_expired';
  return (
    <div className="flex flex-wrap items-center gap-2">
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
        <Button
          variant="ghost"
          className="ml-auto text-danger"
          onClick={() => actions.unlink(badge)}
        >
          {C.unlink}
        </Button>
      ) : null}
    </div>
  );
}
