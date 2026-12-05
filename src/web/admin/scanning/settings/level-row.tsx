import { type AssuranceLevel, levelRank } from '@/shared/contracts/assurance.ts';
import { ASSURANCE_LEVEL_LABEL, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { ErrorLine } from '@/web/ui/error-line.tsx';
import { Callout, SegmentedControl } from '@/web/ui/index.ts';
import { LevelChips, levelChips } from './level-chips.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

/** One minimum: a level segment, the warning a lowered or refused level carries, then its chips. */
export function LevelRow<V extends AssuranceLevel>({
  label,
  levels,
  value,
  stored,
  badgesEnabled,
  staffPin,
  disabled,
  error,
  onChange,
}: {
  label: string;
  levels: readonly V[];
  value: V;
  stored: V;
  badgesEnabled: boolean;
  /** Sign-in and approval take the staff PIN; door access takes badges only. */
  staffPin: boolean;
  disabled: boolean;
  /** The server's refusal of this level. */
  error?: string | undefined;
  onChange: (value: V) => void;
}) {
  const lowered = levelRank(value) < levelRank(stored);
  const top = value === 'top';
  return (
    <div className="grid gap-3 px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="font-semibold text-fg-strong text-sm">{label}</span>
        <SegmentedControl
          label={label}
          options={levels.map((level) => ({
            value: level,
            label: ASSURANCE_LEVEL_LABEL[level],
            disabled,
          }))}
          value={value}
          onValueChange={onChange}
          {...(lowered || top || error ? { tone: 'warn' as const } : {})}
          marked={lowered ? stored : undefined}
        />
      </div>
      {error ? <ErrorLine>{error}</ErrorLine> : null}
      {top && !error ? <Callout tone="warning">{C.topRefused}</Callout> : null}
      {lowered ? (
        <Callout tone="warning">
          {staffPin && value === 'low' ? SCAN_BADGE_COPY.lowerWarning : C.weaker}
        </Callout>
      ) : null}
      <LevelChips set={levelChips(value, { badgesEnabled, staffPin })} />
    </div>
  );
}
