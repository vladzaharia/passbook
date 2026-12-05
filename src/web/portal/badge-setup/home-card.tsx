import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Badge, buttonVariants, Card, CardBody } from '../../ui/index.ts';
import { myBadgesQuery } from './api.ts';
import { isFinished, type MyBadge, needsSetup } from './derive.ts';

const to = (b: MyBadge) => ({ to: '/account/badges/setup', search: { badge: b.badgeId } }) as const;

/** The home page's prompt: the first Live badge that is not finished. Nothing while loading or on error. */
export function BadgeSetupCard() {
  const badge = useQuery(myBadgesQuery).data?.items.find(needsSetup);
  if (!badge) return null;
  return (
    <Link {...to(badge)} className="mb-14 block cursor-pointer">
      <Card>
        <CardBody className="flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-fg-strong">
              {BADGE_SETUP_COPY.finishSetup}
            </span>
            <span className="block truncate text-xs text-fg-muted">{badge.orgName}</span>
          </span>
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </CardBody>
      </Card>
    </Link>
  );
}

/** The Account page's list of staff badges, each Set up or Ready. Hidden when the person has none. */
export function BadgesSection() {
  const items = useQuery(myBadgesQuery).data?.items.filter((b) => b.active) ?? [];
  if (items.length === 0) return null;
  return (
    <section aria-label={COPY.badges} className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-fg-strong">{COPY.badges}</h2>
      <Card>
        <CardBody className="flex flex-col p-0">
          {items.map((b) => (
            <div
              key={b.badgeId}
              className="flex min-h-11 items-center gap-2 border-b border-border px-4 py-2 last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate text-sm text-fg-strong">{b.orgName}</span>
              <Badge tone="neutral">{COPY.role[b.role]}</Badge>
              {isFinished(b) ? (
                <Badge tone="accent">{COPY.ready}</Badge>
              ) : (
                <Link {...to(b)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  {BADGE_SETUP_COPY.setUp}
                </Link>
              )}
            </div>
          ))}
        </CardBody>
      </Card>
    </section>
  );
}
