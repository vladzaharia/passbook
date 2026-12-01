import { ChevronDown } from 'lucide-react';
import { areaSummary } from '@/web/admin/orgs/plan/area-summary.ts';
import { cn } from '@/web/lib/cn.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import type { InclusionItem } from './item.ts';
import { GROUP_AREA } from './row-icons.ts';

/** One collapsed area: icon, name, summary, dots, "N of M", chevron. A button that controls its rows. */
export function AreaHeader({
  title,
  items,
  open,
  panelId,
  onToggle,
}: {
  title: string;
  items: readonly InclusionItem[];
  open: boolean;
  panelId: string;
  onToggle: () => void;
}) {
  const s = areaSummary(title, items);
  const icon = GROUP_AREA[title];
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left hover:bg-state-hover-tint"
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        {icon ? <RowIcon icon={icon} /> : null}
      </span>
      <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
        <span className="block text-sm font-semibold text-fg-strong sm:w-52 sm:shrink-0">
          {title}
        </span>
        <span className="block min-w-0 text-sm text-fg-muted sm:truncate">
          {s.changed > 0 ? (
            <>
              <span className="font-semibold text-accent-fg">{s.changed} changed</span>
              {' · '}
            </>
          ) : null}
          {s.headline}
        </span>
      </span>
      <span aria-hidden className="flex shrink-0 gap-1 max-sm:hidden">
        {s.dots.map((on, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: dots are positional and never reorder
            key={i}
            className={cn(
              'size-2 rounded-full border',
              on ? 'border-accent bg-accent' : 'border-border-strong',
            )}
          />
        ))}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-fg-muted">
        {s.on} of {s.total}
      </span>
      <ChevronDown
        aria-hidden
        className={cn('size-4 shrink-0 text-fg-muted', open && 'rotate-180')}
      />
    </button>
  );
}
