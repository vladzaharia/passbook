import { KeyRound } from 'lucide-react';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import { CredentialChip } from '@/web/ui/credential-chip.tsx';
import { Badge } from '@/web/ui/index.ts';
import { LevelMeter } from '@/web/ui/level-meter.tsx';
import type { ScanStaff } from '../staff-dialogs.tsx';
import type { StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { staffLevel } from './badge-level-column.tsx';
import { OverridesMeter } from './overrides-meter.tsx';

/** The pass factor (Rolling or Static) then the tags a badge accepts, as credential chips. */
function badgeKinds(badge: StaffBadge) {
  const tiers = new Set((badge.tags ?? []).map((t) => t.tier));
  return [
    ...(badge.factor ? [badge.factor] : []),
    ...(tiers.has('secure') ? (['secure-nfc'] as const) : []),
    ...(tiers.has('basic') ? (['basic-nfc'] as const) : []),
  ];
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <dt className="text-fg-muted text-sm">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-fg-strong text-sm">
        {children}
      </dd>
    </div>
  );
}

/** Pass, badge PIN and level for one badge: the facts above its onboarding steps. */
export function BadgeSummary({
  badge,
  staff,
  policy,
}: {
  badge: StaffBadge;
  staff: ScanStaff;
  policy: BadgePolicy | undefined;
}) {
  const pinSet = Boolean(badge.onboarding?.pinSetAt ?? staff.badgePinSet);
  const kinds = badgeKinds(badge);
  return (
    <dl className="grid divide-y divide-border rounded-lg border border-border px-3">
      <Row label={C.pass}>
        <span className="truncate">{badge.templateName ?? C.badgeTitle}</span>
        {kinds.map((kind) => (
          <CredentialChip key={kind} compact kind={kind} />
        ))}
      </Row>
      <Row label={C.badgePin}>
        {pinSet ? (
          <Badge tone="success">
            <KeyRound aria-hidden />
            {C.pinSet}
          </Badge>
        ) : (
          <span className="text-fg-muted">{C.noPin}</span>
        )}
      </Row>
      {policy ? (
        <Row label={C.level}>
          <LevelMeter compact level={staffLevel(staff, policy)} />
        </Row>
      ) : null}
      {policy && staff.overridesThisHour !== undefined ? (
        <Row label={C.thisHour}>
          <OverridesMeter used={staff.overridesThisHour} limit={policy.overrideBudgetPerHour} />
        </Row>
      ) : null}
    </dl>
  );
}
