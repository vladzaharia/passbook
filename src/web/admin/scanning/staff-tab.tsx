import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { api } from '@/web/lib/api.ts';
import { useDebounced } from '@/web/lib/debounce.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { useSession } from '@/web/lib/session.ts';
import { ErrorState, FilterBar } from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useNow } from '../../ui/rel-time.tsx';
import { BadgeDeepLink } from './badges/badge-deep-link.tsx';
import { useBadgePolicy } from './badges/badge-policy.ts';
import { StaffListSchema } from './badges/use-badge-person.ts';
import { StaffBanner } from './staff-banner.tsx';
import { StaffDeskPermissions } from './staff-desk-permissions.tsx';
import {
  type ScanStaff,
  StaffPinDialog,
  StaffResetDialog,
  StaffStatusDialog,
} from './staff-dialogs.tsx';
import { StaffFormDialog } from './staff-form-dialog.tsx';
import { StaffLinkDialog, StaffUnlinkDialog } from './staff-link-dialogs.tsx';
import { StaffPairPhone } from './staff-pair-phone.tsx';
import { StaffPinToolDialog } from './staff-pin-cells.tsx';
import { StaffPinOnlyNotice } from './staff-pin-only-notice.tsx';
import { StaffRoster } from './staff-roster.tsx';
import type { StaffDialog } from './staff-row-actions.tsx';
import { TRAINED_OPTIONS, type TrainedFilter, trainingKey, useTraining } from './staff-training.ts';
import { StaffTrainingDialogs } from './staff-training-dialogs.tsx';

const PAGE = 50;

/** `badgeFor` is the person whose badge panel is open (`?staffId`); `onBadge` opens or closes it. */
export function StaffTab({
  badgeFor,
  onBadge,
}: {
  badgeFor?: string | undefined;
  onBadge: (staffId: string | undefined) => void;
}) {
  const { orgId, membership } = useOrgScope();
  const mode = useMode();
  const { authed } = useSession();
  if (!orgId) return <OrgChooser inline />;
  // Changing organizations closes all dialogs, including any one-time PIN reveal.
  const caps = membership?.capabilities ?? [];
  const canManage = caps.includes('scanning:manage');
  return (
    <OrganizationStaff
      key={`${orgId}:${canManage}:${mode}:${authed?.user.id ?? ''}:${authed?.amr === 'org_sso'}`}
      orgId={orgId}
      canManage={canManage}
      canDeskManage={canManage && mode === 'test' && !!authed && authed.amr !== 'org_sso'}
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
  canDeskManage,
  canRead,
  canTurnOnPinOnly,
  badgeFor,
  onBadge,
}: {
  orgId: string;
  canManage: boolean;
  canDeskManage: boolean;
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
  const zone = useOrgTimeZone(orgId);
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
  const [trained, setTrained] = useState<TrainedFilter>('any');
  const training = useTraining(orgId, { enabled: canRead });
  const narrowed = trained === 'any' ? undefined : trained;
  const matching = useTraining(orgId, {
    enabled: canRead && narrowed !== undefined,
    ...(narrowed ? { filter: narrowed } : {}),
    q,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey });
    void client.invalidateQueries({ queryKey: trainingKey(orgId) });
  };
  const openBadge = useCallback((person: ScanStaff) => onBadge(person.id), [onBadge]);
  const policy = useBadgePolicy(orgId);
  const all =
    staff.data?.pages.flatMap((page) => page.items).filter((person) => person.orgId === orgId) ??
    [];
  const rows = narrowed ? all.filter((p) => matching.byId.has(p.id)) : all;
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = staff;
  // A filtered view reads on until every match is found, so a short first page never hides one.
  useEffect(() => {
    if (narrowed && matching.ready && hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [narrowed, matching.ready, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const settling = narrowed !== undefined && (!matching.ready || Boolean(hasNextPage));
  // No staff yet: the empty state and its Add button stand alone, without a banner or a search.
  const bare = !staff.isPending && !staff.isError && all.length === 0 && !q;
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
              filters={
                training.byId.size > 0
                  ? [
                      {
                        id: 'trained',
                        label: 'Trained',
                        value: trained,
                        defaultValue: 'any',
                        options: TRAINED_OPTIONS,
                        onChange: (v) => setTrained(v as TrainedFilter),
                      },
                    ]
                  : []
              }
              onClear={() => {
                setText('');
                setTrained('any');
              }}
            />
          )}
          <StaffRoster
            rows={rows}
            now={now}
            zone={zone}
            policy={policy}
            canManage={canManage}
            canDeskManage={canDeskManage}
            loading={staff.isPending || settling}
            fetching={staff.isFetching && !staff.isPending}
            hasMore={narrowed ? false : staff.hasNextPage}
            loadingMore={staff.isFetchingNextPage}
            onLoadMore={() => void staff.fetchNextPage()}
            searching={Boolean(q) || trained !== 'any'}
            training={training.byId}
            setDialog={setDialog}
            onBadge={canRead ? openBadge : undefined}
          />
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
      {canDeskManage && dialog?.type === 'desk-permissions' ? (
        <StaffDeskPermissions
          orgId={orgId}
          staff={dialog.staff}
          onClose={() => setDialog(undefined)}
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
      {canManage &&
      (dialog?.type === 'train-signoff' ||
        dialog?.type === 'train-undo' ||
        dialog?.type === 'train-reset') ? (
        <StaffTrainingDialogs
          orgId={orgId}
          dialog={dialog}
          onClose={() => setDialog(undefined)}
          onDone={refresh}
        />
      ) : null}
      {canManage && dialog?.type === 'pin' ? (
        <StaffPinDialog name={dialog.name} pin={dialog.pin} onClose={() => setDialog(undefined)} />
      ) : null}
    </div>
  );
}
