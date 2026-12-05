import { Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { WebhookEndpointDto } from '@/shared/contracts/webhooks.ts';
import { ZAPIER_COPY } from '@/shared/copy/zapier.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { deleteZapConfirm } from '../../lib/confirms-zapier.ts';
import type { DataColumnDef } from '../../ui/data-table-meta.ts';
import {
  ConfirmDialog,
  DataTable,
  IconButton,
  RelTime,
  Sheet,
  SheetContent,
  StateView,
  StatusPill,
  TabsContent,
  toast,
  useNow,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { EVENT_LABEL } from '../../ui/webhooks/labels.ts';
import { Deliveries } from './webhooks/deliveries.tsx';
import { endpointState, STATE_STATUS, stateLabel } from './webhooks/health.ts';
import { useZapierActions, useZapierHooks } from './zapier-api.ts';
import { ZapierGuide } from './zapier-guide.tsx';
import { ZapierKeyCard } from './zapier-key-card.tsx';

const eventOf = (e: WebhookEndpointDto) =>
  e.eventTypes.length === 1
    ? EVENT_LABEL[e.eventTypes[0] as never]
    : `${e.eventTypes.length} events`;

/** Status words, and why a disabled hook stopped. */
function statusLine(e: WebhookEndpointDto, now: number): string {
  const base = stateLabel(e, now);
  return e.status === 'disabled' && e.disabledReason
    ? `${base}: ${ZAPIER_COPY.reasons[e.disabledReason]}`
    : base;
}

/** The Zaps tab: the key, then the hooks this connection owns. Each row opens its deliveries. */
export function ZapsTab({
  connectionId,
  orgId,
  canManage,
}: {
  connectionId: string;
  orgId: string;
  canManage: boolean;
}) {
  const hooks = useZapierHooks(connectionId, orgId);
  const { deleteHook } = useZapierActions(connectionId);
  const now = useNow();
  const [heldKey, setHeldKey] = useState<string>();
  const zone = useOrgTimeZone(orgId);
  const [open, setOpen] = useState<WebhookEndpointDto>();
  const [removing, setRemoving] = useState<WebhookEndpointDto>();
  const rows = hooks.data?.items ?? [];
  const columns = useMemo<DataColumnDef<WebhookEndpointDto, never>[]>(
    () => [
      {
        id: 'event',
        header: 'Event',
        meta: { grow: true },
        cell: ({ row: { original: e } }) => (
          <button
            type="button"
            className="cursor-pointer text-left font-medium text-fg-strong underline-offset-2 hover:underline"
            onClick={() => setOpen(e)}
          >
            {eventOf(e)}
          </button>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        cell: ({ row: { original: e } }) => (
          <StatusPill status={STATE_STATUS[endpointState(e)]}>{statusLine(e, now)}</StatusPill>
        ),
      },
      {
        id: 'last',
        header: 'Last success',
        meta: { nowrap: true, hideBelow: 'sm' },
        cell: ({ row: { original: e } }) =>
          e.lastSuccessAt === null ? (
            <span className="text-fg-subtle">None yet</span>
          ) : (
            <RelTime at={e.lastSuccessAt} now={now} zone={zone} />
          ),
      },
      {
        id: 'created',
        header: 'Created',
        meta: { nowrap: true, hideBelow: 'md' },
        cell: ({ row: { original: e } }) => formatDateTime(e.createdAt),
      },
      ...(canManage
        ? [
            {
              id: 'actions',
              header: () => <span className="sr-only">Actions</span>,
              meta: { nowrap: true },
              cell: ({ row: { original: e } }: { row: { original: WebhookEndpointDto } }) => (
                <IconButton
                  label={`Delete hook for ${eventOf(e)}`}
                  size="sm"
                  icon={<Trash2 aria-hidden />}
                  onClick={() => setRemoving(e)}
                />
              ),
            },
          ]
        : []),
    ],
    [now, zone, canManage],
  );

  return (
    <div className="flex flex-col gap-4">
      <ZapierKeyCard
        connectionId={connectionId}
        orgId={orgId}
        canManage={canManage}
        onSecret={setHeldKey}
      />
      <ZapierGuide
        keyValue={heldKey}
        connectionId={connectionId}
        orgId={orgId}
        lastSeen={rows.reduce<number | null>(
          (at, e) =>
            e.lastSuccessAt !== null && (at === null || e.lastSuccessAt > at)
              ? e.lastSuccessAt
              : at,
          null,
        )}
      />
      {hooks.isError && rows.length === 0 ? (
        <QueryFailed subject="Zaps" error={hooks.error} onRetry={() => hooks.refetch()} />
      ) : (
        <DataTable
          caption="Zaps"
          columns={columns}
          data={rows}
          getRowId={(e) => e.id}
          loading={hooks.isPending}
          fetching={hooks.isFetching && !hooks.isPending}
          empty={<StateView art="plugs" title={ZAPIER_COPY.noZaps} />}
        />
      )}
      <Sheet open={open !== undefined} onOpenChange={(o) => !o && setOpen(undefined)}>
        <SheetContent title="Deliveries" className="sm:w-[560px]">
          <div className="p-4">
            {open ? (
              <Deliveries endpointId={open.id} canManage={canManage} endpointStatus={open.status} />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={removing !== undefined}
        onOpenChange={(o) => !o && setRemoving(undefined)}
        destructive
        {...deleteZapConfirm(removing ? eventOf(removing) : 'Zap')}
        onConfirm={async () => {
          if (!removing) return;
          await deleteHook.mutateAsync(removing.id);
          toast.success('Hook deleted');
        }}
      />
    </div>
  );
}

export function ZapsTabPanel({
  c,
  canManage,
}: {
  c: { id: string; orgId: string };
  canManage: boolean;
}) {
  return (
    <TabsContent value="zaps">
      <ZapsTab connectionId={c.id} orgId={c.orgId} canManage={canManage} />
    </TabsContent>
  );
}
