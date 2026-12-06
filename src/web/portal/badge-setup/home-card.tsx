import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { HOLDER_LIVE_COPY as LIVE } from '@/shared/copy/holder-live.ts';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { Badge, Button, buttonVariants, Card, CardBody } from '../../ui/index.ts';
import { myPassQuery } from '../api.ts';
import { ChangePinDialog } from '../badge-pin-dialog.tsx';
import { LiveCode } from '../live-code.tsx';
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
            <BadgeRow key={b.badgeId} badge={b} />
          ))}
        </CardBody>
      </Card>
    </section>
  );
}

function BadgeRow({ badge: b }: { badge: MyBadge }) {
  const [pinOpen, setPinOpen] = useState(false);
  const mine = useQuery(myPassQuery(b.passId)).data;
  const rolling = mine?.rolling;
  return (
    <div className="flex flex-col gap-3 border-b border-border px-4 py-2 last:border-b-0">
      <div className="flex min-h-11 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm text-fg-strong">{b.orgName}</span>
        <Badge tone="neutral">{COPY.role[b.role]}</Badge>
        {isFinished(b) ? (
          <Badge tone="accent">{COPY.ready}</Badge>
        ) : b.pinSet ? null : (
          <Link {...to(b)} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            {BADGE_SETUP_COPY.setUp}
          </Link>
        )}
      </div>
      {rolling ? (
        <LiveCode
          passId={b.passId}
          intervalS={rolling.intervalS}
          paint={mine?.livePaint}
          className="mb-1"
        />
      ) : null}
      {b.pinSet ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => setPinOpen(true)}>
            {LIVE.changePin}
          </Button>
          <ChangePinDialog staffId={b.staffId} open={pinOpen} onOpenChange={setPinOpen} />
        </div>
      ) : null}
    </div>
  );
}
