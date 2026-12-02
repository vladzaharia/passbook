import { useMemo, useState } from 'react';
import { callOutcome, ACTIVITY_TAB as T } from '@/shared/copy/idp-page.ts';
import { CALL_PHASE } from '@/shared/copy/idp-platform.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { humanizeStatus } from '@/web/lib/status.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import {
  Card,
  CardHeader,
  DataTable,
  LoadMore,
  Select,
  StateView,
  StatusPill,
} from '@/web/ui/index.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useCalls } from '../idp-queries.ts';

interface Call {
  id: number;
  phase: string;
  method: string;
  target: string | null;
  actor: string | null;
  reason: string | null;
  status: string | null;
  at: number;
}

const RANGES = [
  { value: '3600000', label: 'Last hour' },
  { value: '86400000', label: 'Last 24 hours' },
  { value: '604800000', label: 'Last 7 days' },
];
const ALL = 'all';
const PHASES = [
  { value: ALL, label: T.allPhases },
  ...Object.entries(CALL_PHASE).map(([value, label]) => ({ value, label })),
];
const OUTCOME_TONE = { ok: 'success', absent: 'neutral', failed: 'danger' } as const;

function Outcome({ call }: { call: Call }) {
  const outcome = callOutcome(call.status);
  if (outcome === 'none') return <span className="text-fg-muted">—</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <StatusPill status={`call_${outcome}`} tone={OUTCOME_TONE[outcome]}>
        {T.outcome[outcome]}
      </StatusPill>
      {outcome === 'failed' && call.status ? (
        <span className="text-xs text-fg-muted">
          {/^\d+$/.test(call.status) ? call.status : humanizeStatus(call.status)}
        </span>
      ) : null}
    </span>
  );
}

const COLUMNS: DataColumnDef<Call, never>[] = [
  {
    header: 'Time',
    id: 'at',
    meta: { nowrap: true },
    cell: ({ row }) => formatDateTime(row.original.at),
  },
  {
    header: 'Call',
    id: 'call',
    cell: ({ row }) => (
      <div className="min-w-0">
        <code className="font-mono text-xs text-fg-strong">{row.original.method}</code>
        {row.original.target ? (
          <code className="block truncate font-mono text-xs text-fg-muted">
            {row.original.target}
          </code>
        ) : null}
      </div>
    ),
  },
  {
    header: 'Phase',
    id: 'phase',
    meta: { nowrap: true, hideBelow: 'sm' },
    cell: ({ row }) => CALL_PHASE[row.original.phase] ?? humanizeStatus(row.original.phase),
  },
  {
    header: 'Outcome',
    id: 'outcome',
    meta: { nowrap: true },
    cell: ({ row }) => <Outcome call={row.original} />,
  },
  {
    header: 'By',
    id: 'actor',
    meta: { hideBelow: 'xl', nowrap: true },
    cell: ({ row }) => row.original.actor ?? '—',
  },
];

/** The binding's ledger of calls to Polaris ID: ids, methods and codes, never a value. */
export function CallsCard() {
  const [range, setRange] = useState(RANGES[1]?.value ?? '86400000');
  const [phase, setPhase] = useState(ALL);
  // The window start is fixed per choice, so the query key holds still.
  const since = useMemo(() => Date.now() - Number(range), [range]);
  const calls = useCalls(since, true);
  const all = useMemo(() => calls.data?.pages.flatMap((p) => p.items) ?? [], [calls.data]);
  const rows = useMemo(
    () => (phase === ALL ? all : all.filter((c) => c.phase === phase)),
    [all, phase],
  );
  return (
    <Card>
      <CardHeader
        title={T.calls}
        actions={
          <>
            <Select
              label={T.filter}
              options={PHASES}
              value={phase}
              onValueChange={setPhase}
              className="w-auto"
            />
            <Select
              label="Range"
              options={RANGES}
              value={range}
              onValueChange={setRange}
              className="w-auto"
            />
          </>
        }
      />
      {calls.isError && all.length === 0 ? (
        <div className="p-4">
          <QueryFailed
            error={calls.error}
            subject="Calls"
            onRetry={() => calls.refetch()}
            compact
          />
        </div>
      ) : (
        <DataTable
          bare
          caption="Polaris ID calls"
          loading={calls.isPending}
          fetching={calls.isFetching && !calls.isPending && !calls.isFetchingNextPage}
          data={rows}
          getRowId={(c) => String(c.id)}
          columns={COLUMNS}
          empty={<StateView size="inline" art="log" title="No calls" />}
          footer={<LoadMore query={calls} shown={all.length} noun={['call', 'calls']} />}
        />
      )}
    </Card>
  );
}
