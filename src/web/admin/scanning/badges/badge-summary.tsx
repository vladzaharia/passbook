import { KeyRound } from 'lucide-react';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import { CredentialChip } from '@/web/ui/credential-chip.tsx';
import { HourMeter } from '@/web/ui/hour-meter.tsx';
import { Badge } from '@/web/ui/index.ts';
import { LevelGlyph } from '@/web/ui/level-glyph.tsx';
import { RelTime } from '@/web/ui/rel-time.tsx';
import { StaffIdentity } from '@/web/ui/staff-identity.tsx';
import { presenceOf } from '../staff-derive.ts';
import type { ScanStaff } from '../staff-dialogs.tsx';
import type { StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { staffLevel } from './badge-level-column.tsx';

/** The pass factor (Rolling or Static) then the tags a badge accepts, as credential chips. */
function badgeKinds(badge: StaffBadge) {
  const tiers = new Set((badge.tags ?? []).map((t) => t.tier));
  return [
    ...(badge.factor ? [badge.factor] : []),
    ...(tiers.has('secure') ? (['secure-nfc'] as const) : []),
    ...(tiers.has('basic') ? (['basic-nfc'] as const) : []),
  ];
}

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 rounded-lg border border-border p-3">
      <div className="text-fg-muted text-xs uppercase tracking-wide">{label}</div>
      {children}
    </div>
  );
}

/** Who the person is, then pass, badge PIN, level, overrides and today's scans for one badge. */
export function BadgeSummary({
  badge,
  staff,
  policy,
  now,
  zone,
}: {
  badge: StaffBadge;
  staff: ScanStaff;
  policy: BadgePolicy | undefined;
  now: number;
  zone: string;
}) {
  const pinSet = Boolean(badge.onboarding?.pinSetAt ?? staff.badgePinSet);
  const kinds = badgeKinds(badge);
  return (
    <div className="grid gap-3">
      <StaffIdentity big name={staff.name} role={staff.role} presence={presenceOf(staff, now)} />
      <Block label={C.pass}>
        <div className="flex flex-wrap items-center gap-1.5 text-fg-strong text-sm">
          <span className="truncate">{badge.templateName ?? C.badgeTitle}</span>
          {kinds.map((kind) => (
            <CredentialChip key={kind} compact kind={kind} />
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-fg-muted">{C.badgePin}</span>
          {pinSet ? (
            <Badge tone="success">
              <KeyRound aria-hidden />
              {C.pinSet}
            </Badge>
          ) : (
            <span className="text-fg-muted">{C.noPin}</span>
          )}
        </div>
      </Block>
      {policy ? (
        <Block label={C.level}>
          <LevelGlyph big level={staffLevel(staff, policy)} />
        </Block>
      ) : null}
      {policy && staff.overridesThisHour !== undefined ? (
        <Block label={C.thisHour}>
          <HourMeter big used={staff.overridesThisHour} limit={policy.overrideBudgetPerHour} />
        </Block>
      ) : null}
      <Block label={C.headToday}>
        {staff.today > 0 && staff.lastScan ? (
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <b className="text-fg-strong tabular-nums">{staff.today}</b>
            <span className="text-fg-muted">
              {C.lastScan} <RelTime at={staff.lastScan.at} now={now} zone={zone} />
            </span>
          </div>
        ) : (
          <span className="text-fg-muted text-sm">{C.noScans}</span>
        )}
      </Block>
    </div>
  );
}
