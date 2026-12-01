import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { entitlementDef } from '@/shared/contracts/entitlements.ts';
import { ENTITLEMENT_LABEL } from '@/shared/copy/entitlements.ts';
import { FEATURE_GROUPS, formatValue, isOff } from '@/web/admin/orgs/features/values.ts';
import { cn } from '@/web/lib/cn.ts';
import { Badge, ListRow, ListRows } from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import type { InclusionItem } from './item.ts';
import { rowIconFor } from './row-icons.ts';

export interface InclusionsProps {
  items: readonly InclusionItem[];
  mode: 'customer' | 'admin';
  /** Admin: the control at the end of each row. */
  renderAction?: (item: InclusionItem) => ReactNode;
}

function Row({
  item,
  group,
  mode,
  renderAction,
}: {
  item: InclusionItem;
  group: string;
  mode: InclusionsProps['mode'];
  renderAction: InclusionsProps['renderAction'];
}) {
  const icon = rowIconFor(item.key, group);
  const admin = mode === 'admin';
  return (
    <ListRow
      rowId={item.key}
      leading={icon ? <RowIcon icon={icon} /> : undefined}
      title={ENTITLEMENT_LABEL[item.key]}
      pills={
        admin ? (
          <Badge tone={item.source === 'override' ? 'info' : 'neutral'}>
            {item.source === 'override' ? 'Override' : 'Plan'}
          </Badge>
        ) : null
      }
      trailing={
        <>
          <span
            className={cn(
              'text-sm tabular-nums',
              isOff(item.key, item.value) ? 'text-fg-muted' : 'text-fg-strong',
              admin && renderAction && 'mr-2',
            )}
          >
            {formatValue(item.key, item.value)}
          </span>
          {admin ? renderAction?.(item) : null}
        </>
      }
    />
  );
}

/** On and not a block list: a block list names what the plan lacks, so it is never an inclusion. */
const included = (i: InclusionItem) => {
  const def = entitlementDef(i.key);
  return !(def.kind === 'list' && def.block) && !isOff(i.key, i.value);
};

/** The features by area, in FEATURE_GROUPS order. Customers see what is on; admins see every row, collapsed. */
export function InclusionsByArea({ items, mode, renderAction }: InclusionsProps) {
  const byKey = new Map(items.map((i) => [i.key, i]));
  return (
    <div className="flex flex-col gap-3">
      {FEATURE_GROUPS.map((group) => {
        const all = group.keys.flatMap((key) => {
          const item = byKey.get(key);
          return item ? [item] : [];
        });
        const rows = mode === 'customer' ? all.filter((i) => included(i)) : all;
        if (rows.length === 0) return null;
        const list = (
          <ListRows label={group.title}>
            {rows.map((item) => (
              <Row
                key={item.key}
                item={item}
                group={group.title}
                mode={mode}
                renderAction={renderAction}
              />
            ))}
          </ListRows>
        );
        if (mode === 'customer') {
          return (
            <section
              key={group.title}
              aria-label={group.title}
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h3 className="mb-2 text-sm font-semibold text-fg-strong">{group.title}</h3>
              {list}
            </section>
          );
        }
        const on = all.filter((i) => included(i)).length;
        const changed = all.filter((i) => i.source === 'override').length;
        return (
          <details
            key={group.title}
            data-group={group.title}
            className="group rounded-lg border border-border bg-surface"
          >
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm font-semibold text-fg-strong [&::-webkit-details-marker]:hidden">
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-fg-muted group-open:rotate-90"
              />
              <span className="min-w-0 truncate">
                {group.title} · {on} on · {changed} changed
              </span>
            </summary>
            <div className="border-t border-border px-4 py-3">{list}</div>
          </details>
        );
      })}
    </div>
  );
}
