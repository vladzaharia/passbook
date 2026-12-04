import { CalendarPlus, ChevronDown, ChevronUp, Pencil, Undo2, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import { CHANNEL_LABEL } from '@/shared/copy/channels.ts';
import { isOptionKey } from '@/shared/entitlement-options.ts';
import { changedOptions, rawChange } from '@/shared/entitlement-options-display.ts';
import { labelOf, valueText } from '@/web/billing/inclusions/item.ts';
import { rowIconFor } from '@/web/billing/inclusions/row-icons.ts';
import { ValueChange } from '@/web/billing/inclusions/value-change.tsx';
import { cn } from '@/web/lib/cn.ts';
import { formatDateTimeIn, formatDayIn } from '@/web/lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  IconButton,
  ListRow,
  ListRows,
  Select,
} from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { StateView } from '@/web/ui/state-view.tsx';
import { FEATURE_GROUPS } from '../features/values.ts';
import { type ChangedRow, kindLabel } from './changed-rows.ts';

const VISIBLE = 8;
const DAY = 86_400_000;

const groupOf = (key: string) => FEATURE_GROUPS.find((g) => g.keys.some((k) => k === key))?.title;
const iconOf = (key: string | undefined) => {
  const icon = key ? rowIconFor(key, groupOf(key)) : undefined;
  return icon ? <RowIcon icon={icon} /> : undefined;
};

const endsIn = (expiresAt: number, now: number): string => {
  const days = Math.ceil((expiresAt - now) / DAY);
  return days <= 0 ? 'Ends today' : `Ends in ${days} day${days === 1 ? '' : 's'}`;
};

/** The change of one feature: one line per changed option for a split feature, else the whole value. */
function Diff({
  name,
  from,
  to,
  dim,
}: {
  name: EntitlementKey;
  from: EntitlementValue;
  to: EntitlementValue;
  dim?: boolean;
}) {
  const options = changedOptions(name, from, to);
  if (options.length === 0) {
    if (!isOptionKey(name))
      return <ValueChange from={valueText(name, from)} to={valueText(name, to)} dim={dim} />;
    // No line moved: the raw entries both sides, nothing when the values mean the same.
    const raw = rawChange(name, from, to);
    return raw ? <ValueChange from={raw.from} to={raw.to} dim={dim} /> : null;
  }
  return (
    <span className="flex flex-col items-end gap-0.5">
      {options.map((o) => (
        <span
          key={o.line.id}
          className="flex flex-col items-end text-sm sm:flex-row sm:items-center sm:gap-2"
        >
          <span className="text-fg-muted">{o.line.label}</span>
          <ValueChange from={o.from} to={o.to} dim={dim} />
        </span>
      ))}
    </span>
  );
}

type Override = Extract<ChangedRow, { kind: 'override' }>;

function OverrideRow({
  row,
  timeZone,
  now,
  busy,
  onEdit,
  onReset,
}: {
  row: Override;
  timeZone: string;
  now: number;
  busy: boolean;
  onEdit: (key: EntitlementKey) => void;
  onReset: (key: EntitlementKey) => void;
}) {
  const label = labelOf(row.key);
  const soon = !row.expired && row.expiresAt !== null && row.expiresAt - now <= 3 * DAY;
  const meta = [
    row.note,
    row.expiresAt
      ? `${row.expired ? 'Expired' : 'Until'} ${formatDateTimeIn(row.expiresAt, timeZone)}`
      : 'No end date',
  ].filter(Boolean);
  return (
    <ListRow
      rowId={row.key}
      className={cn('first:pt-3 last:pb-3', row.expired && 'opacity-70')}
      leading={iconOf(row.key)}
      title={label}
      pills={
        <>
          <Badge tone="info">{kindLabel('override')}</Badge>
          {row.expired && row.expiresAt ? (
            <Badge tone="warning">Expired {formatDayIn(row.expiresAt, timeZone)}</Badge>
          ) : null}
          {soon && row.expiresAt ? (
            <Badge tone="warning">{endsIn(row.expiresAt, now)}</Badge>
          ) : null}
        </>
      }
      meta={meta.join(' · ')}
      trailing={
        <>
          {row.expired ? (
            <Diff name={row.key} from={row.value} to={row.planValue} dim />
          ) : (
            <Diff name={row.key} from={row.planValue} to={row.value} />
          )}
          <IconButton
            label={`${row.expired ? 'Extend' : 'Edit'} ${label}`}
            size="sm"
            icon={row.expired ? <CalendarPlus aria-hidden /> : <Pencil aria-hidden />}
            disabled={busy}
            onClick={() => onEdit(row.key)}
          />
          <IconButton
            label={`${row.expired ? 'Dismiss' : 'Reset'} ${label}`}
            size="sm"
            icon={row.expired ? <X aria-hidden /> : <Undo2 aria-hidden />}
            disabled={busy}
            onClick={() => onReset(row.key)}
          />
        </>
      }
    />
  );
}

function OtherRow({ row, timeZone }: { row: Exclude<ChangedRow, Override>; timeZone: string }) {
  if (row.kind === 'hold') {
    return (
      <ListRow
        className="first:pt-3 last:pb-3"
        title={CHANNEL_LABEL[row.channel]}
        pills={<Badge tone="warning">{kindLabel('hold')}</Badge>}
        meta={[row.reason, row.at ? formatDateTimeIn(row.at, timeZone) : null]
          .filter(Boolean)
          .join(' · ')}
      />
    );
  }
  const { key, planValue, value } = row;
  const has = key !== undefined && planValue !== undefined && value !== undefined;
  return (
    <ListRow
      rowId={row.key}
      className="first:pt-3 last:pb-3"
      leading={iconOf(row.key)}
      title={row.key ? labelOf(row.key) : row.label}
      pills={<Badge>{kindLabel(row.kind)}</Badge>}
      meta={row.key ? `${row.label} · ${row.detail}` : row.detail}
      trailing={has ? <Diff name={key} from={planValue} to={value} /> : null}
    />
  );
}

const sourceOf = (row: ChangedRow) =>
  row.kind === 'override' && row.expired ? 'expired' : row.kind;

/** What differs from the plan for this org: overrides with their plan value, note and expiry, and wallet holds. */
export function ChangedCard({
  rows,
  timeZone,
  onEdit,
  onReset,
  actions,
  planName,
  busy = false,
  now = Date.now(),
}: {
  rows: readonly ChangedRow[];
  timeZone: string;
  onEdit: (key: EntitlementKey) => void;
  onReset: (key: EntitlementKey) => void;
  /** The header control, such as the override picker. */
  actions?: ReactNode;
  /** Named in the empty state: "It gets exactly what <plan> includes." */
  planName?: string;
  /** A save is in flight: Edit and Reset wait. */
  busy?: boolean;
  now?: number;
}) {
  const [picked, setSource] = useState('all');
  const [all, setAll] = useState(false);
  const count = rows.filter((r) => !(r.kind === 'override' && r.expired)).length;
  const kinds: string[] = [...new Set(rows.map(sourceOf))];
  const source = rows.length > VISIBLE && kinds.includes(picked) ? picked : 'all';
  const shown = source === 'all' ? rows : rows.filter((r) => sourceOf(r) === source);
  const list = all ? shown : shown.slice(0, VISIBLE);
  const more = shown.length - VISIBLE;
  return (
    <Card>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 border-b border-border px-4">
        <h2 className="flex min-w-0 items-center gap-2 py-3 text-sm font-semibold text-fg-strong">
          Changed for this org
          <Badge>{count}</Badge>
        </h2>
        {actions ? (
          <div className="flex min-h-11 flex-wrap items-center gap-1">{actions}</div>
        ) : null}
      </div>
      <CardBody>
        {rows.length === 0 ? (
          <StateView
            size="inline"
            state="empty"
            art="wallet"
            title="Nothing changed for this org."
            line={`It gets exactly what ${planName ?? 'the plan'} includes.`}
          />
        ) : (
          <div className="flex flex-col gap-3">
            {rows.length > VISIBLE ? (
              <Select
                label="Source"
                className="sm:w-56"
                value={source}
                onValueChange={setSource}
                options={[
                  { value: 'all', label: 'All' },
                  ...kinds.map((k) => ({
                    value: k,
                    label: k === 'expired' ? 'Expired' : kindLabel(k),
                  })),
                ]}
              />
            ) : null}
            <ListRows label="Changed for this org">
              {list.map((row) =>
                row.kind === 'override' ? (
                  <OverrideRow
                    key={row.key}
                    row={row}
                    timeZone={timeZone}
                    now={now}
                    busy={busy}
                    onEdit={onEdit}
                    onReset={onReset}
                  />
                ) : (
                  <OtherRow
                    key={row.kind === 'hold' ? `hold-${row.channel}` : `${row.kind}-${row.id}`}
                    row={row}
                    timeZone={timeZone}
                  />
                ),
              )}
            </ListRows>
            {more > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-center"
                onClick={() => setAll(!all)}
              >
                {all ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
                {all ? 'Show fewer' : `Show ${more} more`}
              </Button>
            ) : null}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
