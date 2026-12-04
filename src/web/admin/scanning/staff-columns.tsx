import { IdCard } from 'lucide-react';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { Badge, StatusPill } from '@/web/ui/index.ts';
import { RelTime } from '../../ui/rel-time.tsx';
import { BadgeStateChip } from './badges/badge-chip.tsx';
import { BADGE_ADMIN_COPY } from './badges/badge-copy.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { StaffPinCell, StaffTodayCell } from './staff-pin-cells.tsx';

const ROLE_LABEL = { door: 'Door', desk: 'Desk', manager: 'Manager' } as const;

/** The staff list's columns; `actionCell` stays stable across refetches (flexRender remounts). */
export function staffColumns({
  now,
  actionCell,
  onBadge,
}: {
  now: number;
  actionCell: (props: { row: { original: ScanStaff } }) => React.ReactNode;
  /** Opens the person's badge panel; absent without `scanning:manage`. */
  onBadge: ((person: ScanStaff) => void) | undefined;
}): DataColumnDef<ScanStaff, never>[] {
  return [
    {
      id: 'name',
      header: 'Name',
      meta: { grow: true },
      cell: ({ row }) => (
        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-fg-strong">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-sunken text-fg-muted">
            <IdCard aria-hidden className="size-4" />
          </span>
          <span className="truncate">{row.original.name}</span>
        </span>
      ),
    },
    {
      id: 'role',
      header: 'Role',
      cell: ({ row }) => <Badge>{ROLE_LABEL[row.original.role]}</Badge>,
    },
    {
      id: 'status',
      header: 'Access',
      cell: ({ row }) => (
        <StatusPill status={row.original.disabledAt === null ? 'active' : 'disabled'} />
      ),
    },
    {
      id: 'pin',
      header: 'PIN',
      meta: { nowrap: true },
      cell: ({ row }) => <StaffPinCell person={row.original} />,
    },
    {
      id: 'badge',
      header: BADGE_ADMIN_COPY.column,
      meta: { nowrap: true },
      cell: ({ row }) => {
        const state = row.original.badgeState;
        if (!state || state === 'none')
          return <span className="text-fg-muted">{BADGE_ADMIN_COPY.noBadge}</span>;
        const chip = <BadgeStateChip state={state} />;
        if (!onBadge) return chip;
        return (
          <button
            type="button"
            className="cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            aria-label={`${BADGE_ADMIN_COPY.column}: ${row.original.name}`}
            onClick={() => onBadge(row.original)}
          >
            {chip}
          </button>
        );
      },
    },
    {
      id: 'today',
      header: 'Successful today',
      meta: { numeric: true },
      cell: ({ row }) => <StaffTodayCell person={row.original} />,
    },
    {
      id: 'lastScan',
      header: 'Last scan',
      meta: { hideBelow: 'md' },
      cell: ({ row }) => {
        const last = row.original.lastScan;
        return last ? (
          <span>
            <RelTime at={last.at} now={now} /> · {last.scannerName}
          </span>
        ) : (
          <span className="text-fg-muted">Never</span>
        );
      },
    },
    {
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      cell: actionCell,
    },
  ];
}
