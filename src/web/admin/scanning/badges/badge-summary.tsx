import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import { BadgeStateChip } from '@/web/ui/badge-state-chip.tsx';
import { HourMeter } from '@/web/ui/hour-meter.tsx';
import { TestBadge } from '@/web/ui/index.ts';
import { LevelGlyph } from '@/web/ui/level-glyph.tsx';
import { RelTime } from '@/web/ui/rel-time.tsx';
import type { ScanStaff } from '../staff-dialogs.tsx';
import type { StaffBadge } from './badge-api.ts';
import { BadgeCard } from './badge-card.tsx';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { BadgeLadder } from './badge-ladder.tsx';
import { staffLevel } from './badge-level-column.tsx';
import { badgeSteps } from './badge-steps.ts';
import { BadgeTrack } from './badge-track.tsx';

/** The badge card and setup track, sign-in level and ladder, overrides this hour, and today's scans. */
export function BadgeSummary({
  badge,
  org,
  staff,
  policy,
  now,
  zone,
}: {
  badge: StaffBadge;
  org: string;
  staff: ScanStaff;
  policy: BadgePolicy | undefined;
  now: number;
  zone: string;
}) {
  const level = policy ? staffLevel(staff, policy) : undefined;
  return (
    <>
      <div className="wl-bblk">
        <h4>
          {C.badge}
          {badge.mode === 'test' ? <TestBadge /> : null}
          <BadgeStateChip state={badge.onboarding?.state} className="wl-bsec-chip" />
        </h4>
        <BadgeCard
          badge={badge}
          org={org}
          pinSet={Boolean(badge.onboarding?.pinSetAt ?? staff.badgePinSet)}
        />
        <BadgeTrack steps={badgeSteps(badge, zone, true)} />
      </div>
      {policy && level ? (
        <div className="wl-bblk">
          <h4>
            {C.headSignIn}
            <LevelGlyph big level={level} />
          </h4>
          <BadgeLadder level={level} approve={policy.levels.approve} />
        </div>
      ) : null}
      {policy && staff.overridesThisHour !== undefined ? (
        <div className="wl-bblk">
          <h4>{C.headOverrides}</h4>
          <HourMeter big used={staff.overridesThisHour} limit={policy.overrideBudgetPerHour} />
        </div>
      ) : null}
      <div className="wl-bblk">
        <h4>{C.headToday}</h4>
        <div className="wl-bstats">
          <div>
            <span>{C.scans}</span>
            <b>{staff.today}</b>
          </div>
          <div>
            <span>{C.lastScan}</span>
            <b data-sm="">
              {staff.lastScan ? <RelTime at={staff.lastScan.at} now={now} zone={zone} /> : C.never}
            </b>
          </div>
        </div>
      </div>
    </>
  );
}
