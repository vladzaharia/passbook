import type { AssistantBudget } from '@/shared/contracts/assistant.ts';
import { Badge, Card, CardHeader, DataTable } from '@/web/ui/index.ts';
import type { DataColumnDef } from '@/web/ui/data-table-meta.ts';
import { ALERTS } from './budget-math.ts';

type Row = (typeof ALERTS)[number] & { fired: boolean };

const COLUMNS: DataColumnDef<Row, never>[] = [
  { header: 'Threshold', id: 'at', cell: ({ row }) => `${row.original.at}%` },
  { header: 'Action', id: 'action', cell: ({ row }) => row.original.action },
  {
    header: 'Status',
    id: 'fired',
    cell: ({ row }) =>
      row.original.fired ? <Badge tone="warning">Reached</Badge> : <Badge>Not reached</Badge>,
  },
];

export function AlertsCard({ budget }: { budget: AssistantBudget }) {
  const rows = ALERTS.map((a) => ({ ...a, fired: budget.thresholds.includes(a.at) }));
  return (
    <Card>
      <CardHeader title="Alerts" />
      <DataTable
        bare
        caption="Budget alerts"
        columns={COLUMNS}
        data={rows}
        getRowId={(r) => String(r.at)}
      />
    </Card>
  );
}
