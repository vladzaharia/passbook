import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { ScanStaffSchema } from '@/shared/contracts/scanners.ts';
import { api } from '@/web/lib/api.ts';
import { useDebounced } from '@/web/lib/debounce.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { Button, DataTable, EmptyState, ErrorState, FilterBar } from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useNow } from '../../ui/rel-time.tsx';
import { StaffBanner } from './staff-banner.tsx';
import { type StaffDialog, useStaffColumns } from './staff-columns.tsx';
import { StaffPinDialog, StaffResetDialog, StaffStatusDialog } from './staff-dialogs.tsx';
import { StaffFormDialog } from './staff-form-dialog.tsx';
import { StaffLinkDialog, StaffUnlinkDialog } from './staff-link-dialogs.tsx';
import { StaffPairPhone } from './staff-pair-phone.tsx';
import { StaffPinToolDialog } from './staff-pin-cells.tsx';
import { StaffPinOnlyNotice } from './staff-pin-only-notice.tsx';

const StaffListSchema = z.object({
  items: z.array(ScanStaffSchema),
  pinOnlyOff: z.literal(true).optional(),
  hasMore: z.boolean().optional(),
  nextCursor: z.string().nullish(),
});
const PAGE = 50;

export function StaffTab() {
  const { orgId, membership } = useOrgScope();
  if (!orgId) return <OrgChooser inline />;
  // Changing organizations closes all dialogs, including any one-time PIN reveal.
  const canManage = membership?.capabilities.includes('scanning:manage') ?? false;
  return (
    <OrganizationStaff
      key={`${orgId}:${canManage}`}
      orgId={orgId}
      canManage={canManage}
      canTurnOnPinOnly={membership?.capabilities.includes('org:manage') ?? false}
    />
  );
}

function OrganizationStaff({
  orgId,
  canManage,
  canTurnOnPinOnly,
}: {
  orgId: string;
  canManage: boolean;
  canTurnOnPinOnly: boolean;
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
  const columns = useStaffColumns({ canManage, now, setDialog });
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
      {canManage && (dialog?.type === 'link' || dialog?.type === 'unlink') ? (
        dialog.type === 'link' ? (
          <StaffLinkDialog
            orgId={orgId}
            staff={dialog.staff}
            onClose={() => setDialog(undefined)}
            onSaved={() => {
              setDialog(undefined);
              refresh();
            }}
          />
        ) : (
          <StaffUnlinkDialog
            orgId={orgId}
            staff={dialog.staff}
            onClose={() => setDialog(undefined)}
            onSaved={() => {
              setDialog(undefined);
              refresh();
            }}
          />
        )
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
      {canManage && dialog?.type === 'pin' ? (
        <StaffPinDialog name={dialog.name} pin={dialog.pin} onClose={() => setDialog(undefined)} />
      ) : null}
    </div>
  );
}
