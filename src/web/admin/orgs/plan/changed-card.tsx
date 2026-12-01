import { Pencil, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { EntitlementKey } from '@/shared/contracts/entitlements.ts';
import { CHANNEL_LABEL } from '@/shared/copy/channels.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { rowIconFor } from '@/web/billing/inclusions/row-icons.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  IconButton,
  ListRow,
  ListRows,
} from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { FEATURE_GROUPS, formatValue, isOff } from '../features/values.ts';
import type { ChangedRow } from './changed-rows.ts';

const groupOf = (key: EntitlementKey) => FEATURE_GROUPS.find((g) => g.keys.includes(key))?.title;

function OverrideRow({
  row,
  timeZone,
  onEdit,
  onReset,
}: {
  row: Extract<ChangedRow, { kind: 'override' }>;
  timeZone: string;
  onEdit: (key: EntitlementKey) => void;
  onReset: (key: EntitlementKey) => void;
}) {
  const label = ENTITLEMENT_LABEL[row.key];
  const icon = rowIconFor(row.key, groupOf(row.key));
  const meta = [
    `Plan: ${formatValue(row.key, row.planValue)}`,
    row.note,
    row.expiresAt
      ? `${row.expired ? 'Expired' : 'Until'} ${formatDateTimeIn(row.expiresAt, timeZone)}`
      : null,
  ].filter(Boolean);
  return (
    <ListRow
      rowId={row.key}
      leading={icon ? <RowIcon icon={icon} /> : undefined}
      title={label}
      pills={
        row.expired ? <Badge tone="warning">Expired</Badge> : <Badge tone="info">Override</Badge>
      }
      meta={meta.join(' · ')}
      trailing={
        <>
          <span
            className={cn(
              'mr-2 text-sm tabular-nums',
              isOff(row.key, row.value) ? 'text-fg-muted' : 'text-fg-strong',
            )}
          >
            {formatValue(row.key, row.value)}
          </span>
          <IconButton
            label={`Edit ${label}`}
            size="sm"
            icon={<Pencil aria-hidden />}
            onClick={() => onEdit(row.key)}
          />
          <IconButton
            label={`Reset ${label}`}
            size="sm"
            icon={<Undo2 aria-hidden />}
            onClick={() => onReset(row.key)}
          />
        </>
      }
    />
  );
}

/** What differs from the plan for this org: overrides with their plan value, note and expiry, and wallet holds. */
export function ChangedCard({
  rows,
  timeZone,
  onEdit,
  onReset,
  actions,
}: {
  rows: readonly ChangedRow[];
  timeZone: string;
  onEdit: (key: EntitlementKey) => void;
  onReset: (key: EntitlementKey) => void;
  /** The header control, such as the override picker. */
  actions?: ReactNode;
}) {
  return (
    <Card>
      <CardHeader title="Changed for this org" actions={actions} />
      <CardBody>
        {rows.length === 0 ? (
          <p className="m-0 text-sm text-fg-muted">Nothing changed from the plan.</p>
        ) : (
          <ListRows label="Changed for this org">
            {rows.map((row) => {
              if (row.kind === 'override') {
                return (
                  <OverrideRow
                    key={row.key}
                    row={row}
                    timeZone={timeZone}
                    onEdit={onEdit}
                    onReset={onReset}
                  />
                );
              }
              if (row.kind === 'hold') {
                return (
                  <ListRow
                    key={`hold-${row.channel}`}
                    title={CHANNEL_LABEL[row.channel]}
                    pills={<Badge tone="warning">Held</Badge>}
                    meta={[row.reason, row.at ? formatDateTimeIn(row.at, timeZone) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                );
              }
              return (
                <ListRow
                  key={`${row.kind}-${row.id}`}
                  title={row.label}
                  pills={<Badge>{row.kind}</Badge>}
                  meta={row.detail}
                />
              );
            })}
          </ListRows>
        )}
      </CardBody>
    </Card>
  );
}
