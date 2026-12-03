import type { ReactNode } from 'react';
import { cn } from '@/web/lib/cn.ts';
import { Badge, ListRow } from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import {
  type InclusionItem,
  isLineChanged,
  itemId,
  itemIsOff,
  itemLabel,
  itemValueText,
  sourceLabel,
} from './item.ts';
import { includedText } from './meter-included.ts';
import { rowIconFor } from './row-icons.ts';

/** One feature in either mode: area-coloured icon, name, source pill when changed, value, action slot. */
export function FeatureRow({
  item,
  group,
  pills,
  action,
  included,
}: {
  item: InclusionItem;
  group: string;
  /** Admin: show the source pill on a changed row. */
  pills?: boolean;
  action?: ReactNode;
  /** Customer: what the plan bills as included, shown where the value reads "No limit". */
  included?: number;
}) {
  const icon = rowIconFor(item.key, group);
  const off = itemIsOff(item);
  return (
    <ListRow
      rowId={itemId(item)}
      className="first:pt-3 last:pb-3"
      leading={icon ? <RowIcon icon={icon} /> : undefined}
      title={<span className={cn(off && 'text-fg-muted')}>{itemLabel(item)}</span>}
      pills={
        pills && isLineChanged(item) ? (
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
            {included !== undefined && item.value === null
              ? includedText(included)
              : itemValueText(item)}
          </span>
          {action}
        </>
      }
    />
  );
}
