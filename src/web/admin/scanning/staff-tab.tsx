import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CircleCheck, IdCard, LockOpen, Pencil, RotateCw } from 'lucide-react';
import { useCallback, useState } from 'react';
import { api } from '@/web/lib/api.ts';
import { useDebounced } from '@/web/lib/debounce.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import {
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  RowActions,
} from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useNow } from '../../ui/rel-time.tsx';
import { BADGE_ADMIN_COPY } from './badges/badge-copy.ts';
import { BadgeDeepLink } from './badges/badge-deep-link.tsx';
import { useBadgePolicy, withLevelColumn } from './badges/badge-level-column.tsx';
import { StaffListSchema } from './badges/use-badge-person.ts';
import { StaffBanner } from './staff-banner.tsx';
import { staffColumns } from './staff-columns.tsx';
import {
  type ScanStaff,
  StaffPinDialog,
  StaffResetDialog,
  StaffStatusDialog,
} from './staff-dialogs.tsx';
import { StaffFormDialog } from './staff-form-dialog.tsx';
import { pairPhoneAction, StaffPairPhone } from './staff-pair-phone.tsx';
import { type PinToolDialog, StaffPinToolDialog } from './staff-pin-cells.tsx';
import { StaffPinOnlyNotice } from './staff-pin-only-notice.tsx';

const PAGE = 50;
type StaffDialog =
  | { type: 'create' }
  | { type: 'edit'; staff: ScanStaff }
  | { type: 'status'; staff: ScanStaff }
  | { type: 'reset'; staff: ScanStaff }
  | { type: 'pair'; staff: ScanStaff }
  | { type: 'pin'; name: string; pin: string }
  | PinToolDialog;

/** `badgeFor` is the person whose badge panel is open (`?staffId`); `onBadge` opens or closes it. */
export function StaffTab({
  badgeFor,
  onBadge,
}: {
  badgeFor?: string | undefined;
  onBadge: (staffId: string | undefined) => void;
}) {
  const { orgId, membership } = useOrgScope();
  if (!orgId) return <OrgChooser inline />;
  // Changing organizations closes all dialogs, including any one-time PIN reveal.
  const caps = membership?.capabilities ?? [];
  const canManage = caps.includes('scanning:manage');
  return (
    <OrganizationStaff
      key={`${orgId}:${canManage}`}
      orgId={orgId}
      canManage={canManage}
      canRead={canManage || caps.includes('scanning:read')}
      canTurnOnPinOnly={caps.includes('org:manage')}
      badgeFor={badgeFor}
      onBadge={onBadge}
    />
  );
}

function OrganizationStaff({
  orgId,
  canManage,
  canRead,
  canTurnOnPinOnly,
  badgeFor,
  onBadge,
}: {
  orgId: string;
  canManage: boolean;
  /** `scanning:read`: opens the badge panel read-only. */
  canRead: boolean;
  /** `org:manage`: also links badges and issues setup codes. */
  canTurnOnPinOnly: boolean;
  badgeFor: string | undefined;
  onBadge: (staffId: string | undefined) => void;
}) {
  const client = useQueryClient();
  const mode = useMode();
  const now = useNow();
  const queryKey = ['admin', 'scanning', 'staff', orgId] as const;
  const [dialog, setDialog] = useState<StaffDialog>();
  const [text, setText] = useState('');
  const q = useDebounced(text.trim(), 250);
  const staff = useInfiniteQuery({
    queryKey: [...queryKey, mode, q],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      api.get('/api/v1/scan-staff', StaffListSchema, {
        query: {
          orgId,
          ...(q ? { q } : {}),
          limit: PAGE,
          ...(pageParam ? { cursor: pageParam } : {}),
        },
        signal,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const refresh = () => void client.invalidateQueries({ queryKey });
  const openBadge = useCallback((person: ScanStaff) => onBadge(person.id), [onBadge]);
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
            ...pairPhoneAction(person, () => setDialog({ type: 'pair', staff: person })),
            { label: BADGE_ADMIN_COPY.column, icon: IdCard, onSelect: () => openBadge(person) },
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
    [canManage, openBadge],
  );
  const columns = withLevelColumn(
    staffColumns({ now, actionCell, onBadge: canRead ? openBadge : undefined }),
    useBadgePolicy(orgId),
  );
  const rows =
    staff.data?.pages.flatMap((page) => page.items).filter((person) => person.orgId === orgId) ??
    [];
  // No staff yet: the empty state and its Add button stand alone, without a banner or a search.
  const bare = !staff.isPending && !staff.isError && rows.length === 0 && !q;
  return (
    <div className="grid gap-4">
      {staff.data?.pages[0]?.pinOnlyOff ? (
        <StaffPinOnlyNotice orgId={orgId} canTurnOn={canTurnOnPinOnly} onTurnedOn={refresh} />
      ) : null}
      {bare ? null : (
        <StaffBanner
          mode={mode}
          actions={canManage && !staff.isPending && !staff.isError}
          onUntagged={() => setDialog({ type: 'untagged' })}
          onCreate={() => setDialog({ type: 'create' })}
        />
      )}
      {staff.isError ? (
        <ErrorState
          inline
          subject="staff"
          error={staff.error}
          title={
            isApiError(staff.error) && staff.error.status === 404
              ? 'Staff management is unavailable for this organization.'
              : undefined
          }
          onRetry={() => staff.refetch()}
        />
      ) : (
        <>
          {bare ? null : (
            <FilterBar
              search={{ value: text, onChange: setText, placeholder: 'Search staff' }}
              filters={[]}
              onClear={() => setText('')}
            />
          )}
          <DataTable
            caption="Staff"
            data={rows}
            columns={columns}
            getRowId={(person) => person.id}
            loading={staff.isPending}
            fetching={staff.isFetching && !staff.isPending}
            empty={
              <EmptyState
                art="people"
                title={q ? 'No staff match' : 'No staff yet'}
                action={
                  canManage && !q ? (
                    <Button onClick={() => setDialog({ type: 'create' })}>Add staff</Button>
                  ) : undefined
                }
              />
            }
          />
          {staff.hasNextPage ? (
            <Button
              variant="ghost"
              disabled={staff.isFetchingNextPage}
              onClick={() => void staff.fetchNextPage()}
            >
              Show more staff
            </Button>
          ) : null}
        </>
      )}
      {canManage && (dialog?.type === 'create' || dialog?.type === 'edit') ? (
        <StaffFormDialog
          orgId={orgId}
          staff={dialog.type === 'edit' ? dialog.staff : undefined}
          onClose={() => setDialog(undefined)}
          onSaved={() => {
            setDialog(undefined);
            refresh();
          }}
          onUncertain={refresh}
          onCreated={(name, pin) => {
            setDialog({ type: 'pin', name, pin });
            refresh();
          }}
        />
      ) : null}
      {canManage && dialog?.type === 'status' ? (
        <StaffStatusDialog
          orgId={orgId}
          staff={dialog.staff}
          onClose={() => setDialog((current) => (current?.type === 'status' ? undefined : current))}
          onSaved={refresh}
        />
      ) : null}
      {canManage && dialog?.type === 'reset' ? (
        <StaffResetDialog
          orgId={orgId}
          staff={dialog.staff}
          onClose={() => setDialog((current) => (current?.type === 'reset' ? undefined : current))}
          onUncertain={refresh}
          onReset={(name, pin) => {
            setDialog({ type: 'pin', name, pin });
            refresh();
          }}
        />
      ) : null}
      {canManage && (dialog?.type === 'unlock' || dialog?.type === 'untagged') ? (
        <StaffPinToolDialog
          orgId={orgId}
          dialog={dialog}
          onClose={() => setDialog(undefined)}
          onDone={refresh}
        />
      ) : null}
      {canManage && dialog?.type === 'pair' ? (
        <StaffPairPhone staff={dialog.staff} onClose={() => setDialog(undefined)} />
      ) : null}
      {canRead && badgeFor ? (
        <BadgeDeepLink
          orgId={orgId}
          mode={mode}
          staffId={badgeFor}
          loaded={rows}
          ready={staff.isSuccess && !staff.isPlaceholderData}
          canManage={canManage}
          canLink={canManage && canTurnOnPinOnly}
          onClose={() => onBadge(undefined)}
          onChanged={refresh}
        />
      ) : null}
      {canManage && dialog?.type === 'pin' ? (
        <StaffPinDialog name={dialog.name} pin={dialog.pin} onClose={() => setDialog(undefined)} />
      ) : null}
    </div>
  );
}
