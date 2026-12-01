import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { FEATURE_GROUPS } from '@/web/admin/orgs/features/values.ts';
import { Badge, Button, Card, ListRows } from '@/web/ui/index.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { AreaHeader } from './area-header.tsx';
import { FeatureRow } from './feature-row.tsx';
import { type InclusionItem, isIncluded } from './item.ts';
import { GROUP_AREA } from './row-icons.ts';

export interface InclusionsProps {
  items: readonly InclusionItem[];
  mode: 'customer' | 'admin';
  /** Admin: the control at the end of each row. */
  renderAction?: (item: InclusionItem) => ReactNode;
  /** Customer: the billed allowance by key (`includedByKey`), shown in place of "No limit". */
  included?: Partial<Record<string, number>>;
}

/** The features by area, in FEATURE_GROUPS order. Customers see what is on; admins see one card of collapsed areas. */
export function InclusionsByArea({ items, mode, renderAction, included }: InclusionsProps) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const base = useId();
  const byKey = new Map(items.map((i) => [i.key as string, i]));
  const groups = FEATURE_GROUPS.map((group) => ({
    title: group.title,
    all: group.keys.flatMap((key) => {
      const item = byKey.get(key);
      return item ? [item] : [];
    }),
  })).filter((g) => g.all.length > 0);

  if (mode === 'customer') {
    return (
      <div className="flex flex-col gap-3">
        {groups.map(({ title, all }) => {
          const rows = all.filter((i) => isIncluded(i));
          if (rows.length === 0) return null;
          const icon = GROUP_AREA[title];
          return (
            <section
              key={title}
              aria-label={title}
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-fg-strong">
                {icon ? <RowIcon icon={icon} /> : null}
                {title}
              </h3>
              <ListRows label={title}>
                {rows.map((item) => (
                  <FeatureRow
                    key={item.key}
                    item={item}
                    group={title}
                    included={included?.[item.key]}
                  />
                ))}
              </ListRows>
            </section>
          );
        })}
      </div>
    );
  }

  const every = open.size === groups.length;
  const toggle = (title: string) => {
    const next = new Set(open);
    if (!next.delete(title)) next.add(title);
    setOpen(next);
  };
  return (
    <Card>
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-4">
        <h2 className="flex items-center gap-2 py-3 text-sm font-semibold text-fg-strong">
          Everything included
          <Badge>{groups.reduce((n, g) => n + g.all.length, 0)}</Badge>
        </h2>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen(every ? new Set() : new Set(groups.map((g) => g.title)))}
        >
          {every ? <ChevronsDownUp aria-hidden /> : <ChevronsUpDown aria-hidden />}
          {every ? 'Collapse all' : 'Expand all'}
        </Button>
      </div>
      <div className="divide-y divide-border">
        {groups.map(({ title, all }, n) => {
          const panelId = `${base}-${n}`;
          const isOpen = open.has(title);
          return (
            <div key={title} data-group={title}>
              <AreaHeader
                title={title}
                items={all}
                open={isOpen}
                panelId={panelId}
                onToggle={() => toggle(title)}
              />
              <div
                id={panelId}
                hidden={!isOpen}
                className="border-t border-border px-4 py-3 sm:pl-13"
              >
                <ListRows label={title}>
                  {all.map((item) => (
                    <FeatureRow
                      key={item.key}
                      item={item}
                      group={title}
                      pills
                      action={renderAction?.(item)}
                    />
                  ))}
                </ListRows>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
