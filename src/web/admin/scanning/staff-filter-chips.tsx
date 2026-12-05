// biome-ignore-all lint/a11y/useSemanticElements: a CSS-grid table needs ARIA roles, not table elements
import { cn } from '@/web/lib/cn.ts';
import { BADGE_ADMIN_COPY as C } from './badges/badge-copy.ts';
import type { StaffFilter } from './staff-derive.ts';
import './staff-roster.css';

const CHIPS: readonly { id: StaffFilter; label: string; dot?: 'ok' | 'warn' | 'none' }[] = [
  { id: 'all', label: C.filterAll },
  { id: 'live', label: C.filterLive, dot: 'ok' },
  { id: 'action', label: C.filterAction, dot: 'warn' },
  { id: 'none', label: C.filterNone, dot: 'none' },
];

/** Filter chips, with counts when the whole list is loaded; shown from six staff. */
export function StaffFilterChips({
  value,
  counts,
  onChange,
}: {
  value: StaffFilter;
  /** Absent while more pages remain: a partial count would undercount. */
  counts: Record<StaffFilter, number> | undefined;
  onChange: (filter: StaffFilter) => void;
}) {
  return (
    <div className="wl-fchips" role="group" aria-label={C.filterLabel}>
      {CHIPS.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="wl-fchip"
          aria-pressed={value === chip.id}
          onClick={() => onChange(chip.id)}
        >
          {chip.dot ? <i className={cn('wl-fchip-dot')} data-dot={chip.dot} aria-hidden /> : null}
          {chip.label}
          {counts ? <b>{counts[chip.id]}</b> : null}
        </button>
      ))}
    </div>
  );
}
