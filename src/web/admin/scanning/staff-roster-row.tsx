// biome-ignore-all lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a CSS-grid table needs ARIA roles, not table elements
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import type { TrainingStaffRow } from '@/shared/contracts/scan-training-progress.ts';
import { BadgeStateChip } from '@/web/ui/badge-state-chip.tsx';
import { HourMeter } from '@/web/ui/hour-meter.tsx';
import { LevelGlyph } from '@/web/ui/level-glyph.tsx';
import { RelTime } from '@/web/ui/rel-time.tsx';
import { StaffIdentity } from '@/web/ui/staff-identity.tsx';
import { BADGE_ADMIN_COPY as C } from './badges/badge-copy.ts';
import { staffLevel } from './badges/badge-policy.ts';
import { isLocked, presenceOf } from './staff-derive.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { linkIcon, linkPart } from './staff-link.tsx';
import { StaffTodayCell } from './staff-pin-cells.tsx';
import { type StaffDialog, StaffRowActions } from './staff-row-actions.tsx';
import { StaffTrainingCell } from './staff-training-cell.tsx';
import './staff-roster.css';

function metaOf(
  person: ScanStaff,
  now: number,
  zone: string,
): { text?: string; node?: ReactNode; warn?: boolean; quiet?: boolean } {
  if (person.disabledAt !== null) return { text: C.disabled, quiet: true };
  if (isLocked(person))
    return { text: person.locked ? C.lockedScanner : C.lockedToday, warn: true };
  if (person.pinResetRequired) return { text: C.needsPin, warn: true };
  const link = linkPart(person);
  const last = person.lastScan;
  if (!link && !last) return {};
  return {
    node: (
      <>
        {link}
        {last ? (
          <span className="wl-si-last">
            {link ? '· ' : ''}
            {C.lastScan} <RelTime at={last.at} now={now} zone={zone} />
          </span>
        ) : null}
      </>
    ),
  };
}

/** One staff row: identity, sign-in level and badge, overrides, today, actions. */
export function StaffRosterRow({
  person,
  index,
  now,
  zone,
  policy,
  canManage,
  canDeskManage,
  setDialog,
  onBadge,
  training,
}: {
  person: ScanStaff;
  index: number;
  now: number;
  zone: string;
  policy: BadgePolicy | undefined;
  canManage: boolean;
  canDeskManage: boolean;
  setDialog: (dialog: StaffDialog) => void;
  onBadge: ((person: ScanStaff) => void) | undefined;
  training: TrainingStaffRow | undefined;
}) {
  const meta = metaOf(person, now, zone);
  const hours =
    policy && person.overridesThisHour !== undefined ? (
      <HourMeter used={person.overridesThisHour} limit={policy.overrideBudgetPerHour} />
    ) : null;
  const open = onBadge ? () => onBadge(person) : undefined;
  const onKey = open
    ? (e: KeyboardEvent) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          open();
        }
      }
    : undefined;
  return (
    <div
      role="row"
      tabIndex={open ? 0 : undefined}
      aria-label={open ? C.openBadge(person.name) : undefined}
      data-staff-id={person.id}
      className="wl-rgrid wl-rrow"
      data-open={open ? '' : undefined}
      data-off={person.disabledAt !== null ? '' : undefined}
      data-enter=""
      data-testid={`staff-row-${person.id}`}
      style={{ '--i': Math.min(index, 14) } as CSSProperties}
      onClick={open ? () => open() : undefined}
      onKeyDown={onKey}
    >
      <div role="cell" className="min-w-0">
        <StaffIdentity
          name={person.name}
          role={person.role}
          presence={presenceOf(person, now)}
          nameAfter={linkIcon(person)}
          meta={meta.text ?? meta.node}
          metaTone={meta.warn ? 'warn' : meta.quiet ? 'quiet' : undefined}
        />
      </div>
      <div role="cell" className="wl-c-sign">
        {policy ? <LevelGlyph level={staffLevel(person, policy)} /> : null}
        <BadgeStateChip state={person.badgeState} noBadge={C.noBadge} />
        {hours ? <span className="wl-hm-m">{hours}</span> : null}
      </div>
      <div role="cell" className="wl-c-hr">
        {hours}
      </div>
      <div role="cell" className="wl-c-trn">
        {training ? <StaffTrainingCell rounds={training.rounds} zone={zone} /> : null}
      </div>
      <div role="cell" className="wl-c-today">
        {person.today > 0 ? (
          <>
            <b>
              <StaffTodayCell person={person} />
            </b>
            {person.lastScan ? (
              <span>
                <RelTime at={person.lastScan.at} now={now} zone={zone} />
                <span className="sr-only"> at {person.lastScan.scannerName}</span>
              </span>
            ) : null}
          </>
        ) : (
          <span data-none="">{C.noScans}</span>
        )}
      </div>
      <div role="cell" className="wl-act" onClick={(e) => e.stopPropagation()}>
        {canManage ? (
          <StaffRowActions
            person={person}
            canDeskManage={canDeskManage}
            setDialog={setDialog}
            onBadge={onBadge}
            training={training}
          />
        ) : null}
      </div>
    </div>
  );
}
