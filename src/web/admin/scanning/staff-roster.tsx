// biome-ignore-all lint/a11y/useSemanticElements lint/a11y/useFocusableInteractive lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: a CSS-grid table needs ARIA roles, not table elements
import { Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { BadgePolicy } from '@/shared/contracts/scan-badges.ts';
import type { TrainingStaffRow } from '@/shared/contracts/scan-training-progress.ts';
import { STAFF_TRAINING_COPY as TC } from '@/shared/copy/scan-practice-staff.ts';
import { Button, InfoTip, Skeleton } from '@/web/ui/index.ts';
import { StateView } from '@/web/ui/state-view.tsx';
import { BADGE_ADMIN_COPY as C } from './badges/badge-copy.ts';
import { matchesFilter, type StaffFilter } from './staff-derive.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { StaffFilterChips } from './staff-filter-chips.tsx';
import { StaffRosterRow } from './staff-roster-row.tsx';
import type { StaffDialog } from './staff-row-actions.tsx';
import './staff-roster.css';

/** Filter chips show from this many staff. */
export const CHIPS_FROM = 6;
/** Rows get tighter above this many staff. */
export const DENSE_ABOVE = 20;
/** The inline Add staff row shows below this many staff. */
const ADD_ROW_BELOW = 6;

export function StaffRoster({
  rows,
  now,
  zone,
  policy,
  canManage,
  canDeskManage = false,
  loading,
  fetching,
  hasMore,
  loadingMore,
  onLoadMore,
  searching,
  setDialog,
  onBadge,
  training,
}: {
  rows: ScanStaff[];
  now: number;
  zone: string;
  policy: BadgePolicy | undefined;
  canManage: boolean;
  canDeskManage?: boolean;
  loading: boolean;
  fetching: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  searching: boolean;
  setDialog: (dialog: StaffDialog) => void;
  onBadge: ((person: ScanStaff) => void) | undefined;
  training?: ReadonlyMap<string, TrainingStaffRow> | undefined;
}) {
  const [filter, setFilter] = useState<StaffFilter>('all');
  const counts = useMemo(
    () => ({
      all: rows.length,
      live: rows.filter((p) => matchesFilter(p, 'live', now)).length,
      action: rows.filter((p) => matchesFilter(p, 'action', now)).length,
      none: rows.filter((p) => matchesFilter(p, 'none', now)).length,
    }),
    [rows, now],
  );
  const chips = rows.length >= CHIPS_FROM;
  const active = chips ? filter : 'all';
  const shown = useMemo(
    () => (active === 'all' ? rows : rows.filter((p) => matchesFilter(p, active, now))),
    [rows, active, now],
  );
  if (!loading && rows.length === 0)
    return (
      <StateView
        size="inline"
        state="empty"
        art="people"
        title={searching ? 'No staff match' : 'No staff yet'}
        action={
          canManage && !searching ? (
            <Button onClick={() => setDialog({ type: 'create' })}>{C.addStaff}</Button>
          ) : undefined
        }
      />
    );
  return (
    <div className="grid gap-3">
      {chips ? (
        <StaffFilterChips
          value={active}
          counts={hasMore ? undefined : counts}
          onChange={setFilter}
        />
      ) : null}
      <div className="wl-roster" data-dense={rows.length > DENSE_ABOVE ? '' : undefined}>
        <div role="table" aria-label={C.rosterLabel} aria-busy={fetching || undefined}>
          <div className="wl-rgrid wl-rhead" role="row">
            <span role="columnheader">{C.headStaff}</span>
            <span role="columnheader">{C.headSignIn}</span>
            <span role="columnheader">
              <span className={policy ? undefined : 'sr-only'}>{C.headOverrides}</span>
            </span>
            <span role="columnheader" className="wl-htrn">
              {TC.head}
            </span>
            <span role="columnheader" className="wl-r wl-ctd">
              <span className="inline-flex items-center justify-end gap-1">
                {C.headToday}
                <InfoTip label={C.todayTipLabel}>{C.todayTip}</InfoTip>
              </span>
            </span>
            <span role="columnheader" className="sr-only">
              Actions
            </span>
          </div>
          {!loading && shown.length > 0 ? (
            <div className="wl-dim" role="rowgroup">
              {shown.map((person, i) => (
                <StaffRosterRow
                  key={person.id}
                  person={person}
                  index={i}
                  now={now}
                  zone={zone}
                  policy={policy}
                  canManage={canManage}
                  canDeskManage={canDeskManage}
                  setDialog={setDialog}
                  onBadge={onBadge}
                  training={training?.get(person.id)}
                />
              ))}
            </div>
          ) : null}
        </div>
        {loading ? (
          <div role="status" className="grid gap-px p-4">
            <span className="sr-only">Loading</span>
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : shown.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-fg-muted">{C.noMatch}</p>
        ) : null}
        {canManage && !loading && rows.length > 1 && rows.length < ADD_ROW_BELOW ? (
          <button type="button" className="wl-radd" onClick={() => setDialog({ type: 'create' })}>
            <i>
              <Plus aria-hidden />
            </i>
            {C.addStaff}
          </button>
        ) : null}
        {!loading && (rows.length >= CHIPS_FROM || hasMore) ? (
          <div className="wl-rfoot">
            <span>{C.staffCount(rows.length)}</span>
            {hasMore ? (
              <Button variant="outline" size="sm" loading={loadingMore} onClick={onLoadMore}>
                {C.loadMore}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
