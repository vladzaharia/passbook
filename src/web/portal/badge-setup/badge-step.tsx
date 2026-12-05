import { useQuery } from '@tanstack/react-query';
import { Check, Circle } from 'lucide-react';
import { useMemo } from 'react';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { ASSURANCE_LEVEL_LABEL, BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { PassCard } from '../../pass-card/PassCard.tsx';
import { Badge } from '../../ui/index.ts';
import { myPassQuery } from '../api.ts';
import { toView } from '../pass-view.ts';
import { isClaimPending, type MyBadge } from './derive.ts';

/** Whose badge this is, what each factor gets it, and why it may not go on. */
export function BadgeStep({ badge }: { badge: MyBadge }) {
  const pass = useQuery(myPassQuery(badge.passId)).data;
  const view = useMemo(() => (pass ? toView(pass) : null), [pass]);
  const line = !badge.active
    ? BADGE_SETUP_COPY.badgeOff
    : isClaimPending(badge)
      ? BADGE_SETUP_COPY.claimPending
      : badge.mode === 'test'
        ? BADGE_SETUP_COPY.testBadge
        : null;
  const rows = [
    {
      id: 'badge',
      label: COPY.ladder.badge,
      value: ASSURANCE_LEVEL_LABEL.medium,
      on: badge.active,
    },
    { id: 'pin', label: COPY.ladder.pin, value: ASSURANCE_LEVEL_LABEL.high, on: badge.pinSet },
    {
      id: 'tag',
      label: COPY.ladder.tag,
      value: COPY.ladder.tagKind,
      on: badge.onboarding?.hasTag === true,
    },
  ];
  return (
    <div className="flex max-w-md flex-col gap-3">
      {view ? <PassCard view={view} face="front" className="w-full max-w-[16rem]" /> : null}
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-semibold text-fg-strong">{badge.orgName}</p>
        <Badge tone="neutral">{COPY.role[badge.role]}</Badge>
      </div>
      <ul className="flex flex-col">
        {rows.map((r) => (
          <li
            key={r.id}
            className="flex min-h-11 items-center gap-2 border-b border-border py-2 last:border-b-0"
          >
            {r.on ? (
              <Check aria-hidden className="size-4 text-success" />
            ) : (
              <Circle aria-hidden className="size-4 text-fg-muted" />
            )}
            <span className="min-w-0 flex-1 text-sm text-fg-strong">{r.label}</span>
            <Badge tone="neutral">{r.value}</Badge>
          </li>
        ))}
      </ul>
      {line ? <p className="text-sm text-fg-muted">{line}</p> : null}
    </div>
  );
}
