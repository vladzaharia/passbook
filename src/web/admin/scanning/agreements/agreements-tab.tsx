import { Link, useNavigate } from '@tanstack/react-router';
import { ArchiveRestore, FileSignature, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Agreement } from '@/shared/contracts/scan-agreements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements/labels.ts';
import { PRESET_LABEL } from '@/shared/copy/entitlements/text.ts';
import { useOrgTimeZone } from '@/web/admin/settings/use-org-time-zone.ts';
import { archiveAgreementConfirm } from '@/web/lib/confirms-agreements.ts';
import { formatShortDateIn } from '@/web/lib/format.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { IncludedFromView } from '@/web/ui/included-from.tsx';
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  RowActions,
  StatusPill,
  toast,
} from '@/web/ui/index.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { useEntitled } from '../plan-gate.ts';
import { AgreementDialog } from './agreement-dialog.tsx';
import { useAgreements, usePatchAgreement } from './api.ts';
import { AGREEMENT_COPY } from './copy.ts';

const KEY = 'scanning.kioskWalkIn';
const status = (a: Agreement) => (a.archivedAt ? 'archived' : a.current ? 'live' : 'draft');

export function AgreementsTab() {
  const { orgId, membership } = useOrgScope();
  if (!orgId) return <OrgChooser inline />;
  const caps = membership?.capabilities ?? [];
  return (
    <OrgAgreements
      key={orgId}
      orgId={orgId}
      canManage={caps.includes('scanning:manage')}
      canPlan={caps.includes('org:manage')}
    />
  );
}

function OrgAgreements({
  orgId,
  canManage,
  canPlan,
}: {
  orgId: string;
  canManage: boolean;
  canPlan: boolean;
}) {
  const navigate = useNavigate();
  const entitled = useEntitled(orgId, KEY);
  const list = useAgreements(orgId);
  const patch = usePatchAgreement();
  const zone = useOrgTimeZone(orgId);
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<Agreement>();
  const included = !entitled || gatedFeature(list.error) === KEY;
  if (included) {
    return (
      <IncludedFromView
        plan={{ id: 'business', name: PRESET_LABEL.business }}
        line={`${ENTITLEMENT_LABEL[KEY]}.`}
        canManage={canPlan}
        planHref={`/admin/o/${orgId}/plan`}
      />
    );
  }
  if (list.isError) {
    return <QueryFailed error={list.error} subject="Agreements" onRetry={() => list.refetch()} />;
  }
  const rows = list.data ?? [];
  const restore = (a: Agreement) =>
    void patch
      .mutateAsync({ id: a.id, body: { archived: false } })
      .then(() => toast.success(`${a.title} restored`))
      .catch((cause) => toast.error(cause, 'Could not restore'));
  const columns: DataColumnDef<Agreement, never>[] = [
    {
      id: 'title',
      header: 'Title',
      meta: { grow: true },
      cell: ({ row }) => (
        <span className="inline-flex min-w-0 items-center gap-2 font-medium text-fg-strong">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-sunken text-fg-muted">
            <FileSignature aria-hidden className="size-4" />
          </span>
          <Link
            className="truncate text-fg-strong hover:underline"
            to="/admin/o/$orgId/scanning/agreements/$agreementId"
            params={{ orgId, agreementId: row.original.id }}
          >
            {row.original.title}
          </Link>
        </span>
      ),
    },
    {
      id: 'kind',
      header: 'Kind',
      cell: ({ row }) => <Badge>{AGREEMENT_COPY.kind[row.original.kind]}</Badge>,
    },
    {
      id: 'version',
      header: 'Version',
      meta: { nowrap: true },
      cell: ({ row }) => (row.original.current ? `v${row.original.current.version}` : '—'),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusPill status={status(row.original)} />,
    },
    {
      id: 'published',
      header: 'Published',
      meta: { nowrap: true, hideBelow: 'md' },
      cell: ({ row }) =>
        row.original.current?.publishedAt
          ? formatShortDateIn(row.original.current.publishedAt, zone)
          : '—',
    },
    ...(canManage
      ? [
          {
            id: 'actions',
            header: '',
            meta: { nowrap: true },
            cell: ({ row }: { row: { original: Agreement } }) => {
              const a = row.original;
              return (
                <RowActions
                  label={`Actions for ${a.title}`}
                  actions={[
                    {
                      label: 'Edit',
                      icon: Pencil,
                      onSelect: () =>
                        void navigate({
                          to: '/admin/o/$orgId/scanning/agreements/$agreementId',
                          params: { orgId, agreementId: a.id },
                        }),
                    },
                    a.archivedAt
                      ? { label: 'Restore', icon: ArchiveRestore, onSelect: () => restore(a) }
                      : {
                          label: 'Archive',
                          icon: Trash2,
                          destructive: true,
                          onSelect: () => setArchiving(a),
                        },
                  ]}
                />
              );
            },
          } satisfies DataColumnDef<Agreement, never>,
        ]
      : []),
  ];
  return (
    <div className="grid gap-4">
      {rows.length > 0 && canManage ? (
        <div className="flex justify-end">
          <Button iconStart={<Plus aria-hidden />} onClick={() => setCreating(true)}>
            {AGREEMENT_COPY.newAgreement}
          </Button>
        </div>
      ) : null}
      <DataTable
        caption="Agreements"
        data={rows}
        columns={columns}
        getRowId={(a) => a.id}
        loading={list.isPending}
        empty={
          <EmptyState
            art="log"
            title={AGREEMENT_COPY.empty}
            action={
              canManage ? (
                <Button onClick={() => setCreating(true)}>{AGREEMENT_COPY.newAgreement}</Button>
              ) : undefined
            }
          />
        }
      />
      {creating ? <AgreementDialog orgId={orgId} onClose={() => setCreating(false)} /> : null}
      {archiving ? (
        <ConfirmDialog
          open
          destructive
          onOpenChange={(open) => !open && setArchiving(undefined)}
          {...archiveAgreementConfirm(archiving.title)}
          onConfirm={async () => {
            await patch.mutateAsync({ id: archiving.id, body: { archived: true } });
            toast.success(`${archiving.title} archived`);
          }}
        />
      ) : null}
    </div>
  );
}
