import type { ReactNode } from 'react';
import { cn } from '@/web/lib/cn.ts';
import { Badge, ListRow } from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import {
  type InclusionItem,
  isChanged,
  isOffValue,
  labelOf,
  sourceLabel,
  valueText,
} from './item.ts';
import { rowIconFor } from './row-icons.ts';

/** One feature in either mode: area-coloured icon, name, source pill when changed, value, action slot. */
export function FeatureRow({
  item,
  group,
  pills,
  action,
}: {
  item: InclusionItem;
  group: string;
  /** Admin: show the source pill on a changed row. */
  pills?: boolean;
  action?: ReactNode;
}) {
  const icon = rowIconFor(item.key, group);
  const off = isOffValue(item.key, item.value);
  return (
    <ListRow
      rowId={item.key}
      className="first:pt-3 last:pb-3"
      leading={icon ? <RowIcon icon={icon} /> : undefined}
      title={<span className={cn(off && 'text-fg-muted')}>{labelOf(item.key)}</span>}
      pills={
        pills && isChanged(item) ? (
          <Badge tone={item.source === 'override' ? 'info' : 'neutral'}>
            {sourceLabel(item.source)}
          </Badge>
        ) : null
      }
      trailing={
        <>
          <span
            className={cn(
              'text-sm tabular-nums',
              off ? 'text-fg-muted' : 'font-semibold text-fg-strong',
            )}
          >
            {valueText(item.key, item.value)}
          </span>
          {action}
        </>
      }
    />
  );
}
