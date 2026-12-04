import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Badge } from '../../ui/index.ts';
import { isClaimPending, type MyBadge } from './derive.ts';

/** Whose badge this is, and why it may not go on. */
export function BadgeStep({ badge }: { badge: MyBadge }) {
  const line = !badge.active
    ? BADGE_SETUP_COPY.badgeOff
    : isClaimPending(badge)
      ? BADGE_SETUP_COPY.claimPending
      : badge.mode === 'test'
        ? BADGE_SETUP_COPY.testBadge
        : null;
  return (
    <div className="flex max-w-md flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold text-fg-strong">{badge.orgName}</p>
        <Badge tone="neutral">{COPY.role[badge.role]}</Badge>
      </div>
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
    </div>
  );
}
