import {
  Ban,
  CircleCheck,
  IdCard,
  Link2,
  Link2Off,
  LockOpen,
  Pencil,
  RotateCw,
} from 'lucide-react';
import { useCallback } from 'react';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { Badge, RowActions, StatusPill } from '@/web/ui/index.ts';
import { RelTime } from '@/web/ui/rel-time.tsx';
import { BadgeStateChip } from './badges/badge-chip.tsx';
import { BADGE_ADMIN_COPY } from './badges/badge-copy.ts';
import type { ScanStaff } from './staff-dialogs.tsx';
import { pairPhoneAction } from './staff-pair-phone.tsx';
import { type PinToolDialog, StaffPinCell, StaffTodayCell } from './staff-pin-cells.tsx';

const ROLE_LABEL = { door: 'Door', desk: 'Desk', manager: 'Manager' } as const;

export type StaffDialog =
  | { type: 'create' }
  | { type: 'edit'; staff: ScanStaff }
  | { type: 'status'; staff: ScanStaff }
  | { type: 'reset'; staff: ScanStaff }
  | { type: 'pair'; staff: ScanStaff }
  | { type: 'link'; staff: ScanStaff }
  | { type: 'unlink'; staff: ScanStaff }
  | { type: 'pin'; name: string; pin: string }
  | PinToolDialog;

export function useStaffColumns({
  canManage,
  now,
  zone,
  setDialog,
  onBadge,
}: {
  canManage: boolean;
  now: number;
  zone: string;
  setDialog: (dialog: StaffDialog) => void;
  /** Opens the person's badge panel; absent without `scanning:read`. */
  onBadge: ((person: ScanStaff) => void) | undefined;
}): DataColumnDef<ScanStaff, never>[] {
  // flexRender treats cell callbacks as components, so keep this one stable across
  // refetches and clock ticks rather than remounting an open action menu.
  const actionCell = useCallback(
    ({ row }: { row: { original: ScanStaff } }) => {
      if (!canManage) return null;
      const person = row.original;
      const disabled = person.disabledAt !== null;
      return (
        <RowActions
          label={`Actions for ${person.name}`}
          actions={[
            {
              label: 'Edit',
              icon: Pencil,
              onSelect: () => setDialog({ type: 'edit', staff: person }),
            },
            ...(disabled
              ? []
              : [
                  person.link
                    ? {
                        label: 'Unlink person',
                        icon: Link2Off,
                        onSelect: () => setDialog({ type: 'unlink', staff: person }),
                      }
                    : {
                        label: 'Link person',
                        icon: Link2,
                        onSelect: () => setDialog({ type: 'link', staff: person }),
                      },
                ]),
            ...pairPhoneAction(person, () => setDialog({ type: 'pair', staff: person })),
            ...(onBadge
              ? [{ label: BADGE_ADMIN_COPY.column, icon: IdCard, onSelect: () => onBadge(person) }]
              : []),
            {
              label: 'Reset PIN',
              icon: RotateCw,
              onSelect: () => setDialog({ type: 'reset', staff: person }),
            },
            ...(person.pinLockedToday
              ? [
                  {
                    label: 'Unlock PIN',
                    icon: LockOpen,
                    onSelect: () => setDialog({ type: 'unlock', staff: person }),
                  },
                ]
              : []),
            {
              label: disabled ? 'Enable' : 'Disable',
              icon: disabled ? CircleCheck : Ban,
              destructive: !disabled,
              onSelect: () => setDialog({ type: 'status', staff: person }),
            },
          ]}
        />
      );
    },
    [canManage, setDialog, onBadge],
  );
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
      id: 'link',
      header: 'Linked person',
      meta: { hideBelow: 'md' },
      cell: ({ row }) => {
        const link = row.original.link;
        return link ? (
          <span className="truncate">{link.name ?? 'PassBook user'}</span>
        ) : (
          <span className="text-fg-muted">None</span>
        );
      },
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
            <RelTime at={last.at} now={now} zone={zone} /> · {last.scannerName}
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
