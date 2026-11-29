import type { z } from 'zod';
import type { WorkflowRunSchema } from '@/shared/contracts/status.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { requestIdOf } from '@/web/lib/errors.ts';
import {
  Card,
  CardBody,
  CardHeader,
  DataTable,
  RowLink,
  SkeletonRows,
  StateView,
  StatusPill,
} from '@/web/ui/index.ts';
import { formatDateTime } from '../../lib/format.ts';
import { workflowErrorMessage, workflowKindLabel } from './labels.ts';
import { useWorkflowRuns } from './queries.ts';

type Run = z.infer<typeof WorkflowRunSchema>;

/**
 * The page a run acted on. A finished import names its template; a rejected one only has its
 * upload, whose report lives on the upload page.
 */
export function runLink(r: Run): { to: string; search?: Record<string, string> } | undefined {
  if (!r.targetId) return undefined;
  if (r.kind === 'connection_sync') return { to: `/admin/connections/${r.targetId}` };
  if (r.kind === 'template_import' && r.targetId === r.instanceId)
    return { to: '/admin/templates/upload', search: { upload: r.instanceId } };
  if (r.kind === 'broadcast') return { to: `/admin/messages/${r.targetId}` };
  if (r.kind === 'template_import' || r.kind === 'bulk_reissue')
    return { to: `/admin/templates/${r.targetId}` };
  return undefined;
}

export function WorkflowRuns({ orgName }: { orgName: (id: string | null) => string | undefined }) {
  const runs = useWorkflowRuns();
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Recent workflow runs" />
      {runs.isPending ? (
        <CardBody>
          <SkeletonRows rows={3} label="Loading workflow runs" />
        </CardBody>
      ) : runs.isError ? (
        <CardBody>
          <StateView
            size="inline"
            state="failed"
            alert
            title={STATE_COPY.errorTitle}
            line="Runs did not load."
            reference={requestIdOf(runs.error)}
            onRetry={() => runs.refetch()}
          />
        </CardBody>
      ) : (
        <DataTable
          caption="Workflow runs"
          bare
          className="[&_td:first-child]:pl-4 [&_td:last-child]:pr-4 [&_th:first-child]:pl-4 [&_th:last-child]:pr-4"
          data={runs.data.items}
          getRowId={(r) => r.instanceId}
          empty={<StateView size="inline" art="runs" title="No workflow runs" />}
          columns={[
            {
              header: 'Workflow',
              id: 'kind',
              cell: ({ row }) => {
                const link = runLink(row.original);
                const label = workflowKindLabel(row.original.kind);
                return link ? (
                  <RowLink to={link.to} search={link.search}>
                    {label}
                  </RowLink>
                ) : (
                  <span className="font-medium text-fg-strong">{label}</span>
                );
              },
            },
            {
              header: 'Status',
              id: 'status',
              cell: ({ row }) => <StatusPill status={row.original.status} />,
            },
            {
              header: 'Organization',
              id: 'org',
              meta: { nowrap: true, hideBelow: 'lg' },
              cell: ({ row }) =>
                orgName(row.original.orgId) ?? <span className="text-fg-subtle">—</span>,
            },
            {
              header: 'Started',
              id: 'started',
              meta: { nowrap: true },
              cell: ({ row }) => formatDateTime(row.original.startedAt),
            },
            {
              header: 'Error',
              id: 'error',
              cell: ({ row }) =>
                row.original.errorCode ? (
                  <span title={row.original.errorCode} className="min-w-48 whitespace-normal">
                    {workflowErrorMessage(row.original.kind, row.original.errorCode)}
                  </span>
                ) : (
                  <span className="text-fg-subtle">—</span>
                ),
            },
          ]}
        />
      )}
    </Card>
  );
}
