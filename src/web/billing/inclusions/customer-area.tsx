import { FOOTER_SAMPLE, PLAN_COPY } from '@/shared/copy/plans.ts';
import type { FooterLevel } from '@/shared/plan-facts.ts';
import { cn } from '@/web/lib/cn.ts';
import { RowIcon } from '@/web/ui/row-icon.tsx';
import { type InclusionItem, isOffValue, labelOf, valueText } from './item.ts';
import { includedText } from './meter-included.ts';
import { GROUP_AREA, rowIconFor } from './row-icons.ts';

const rowClass =
  'flex min-h-9 items-center justify-between gap-3 border-b border-border py-1.5 text-sm leading-5';

/** One area for a customer: label and value pairs, two columns once the card is wide enough. */
export function CustomerArea({
  title,
  rows,
  included,
  footer,
}: {
  title: string;
  rows: readonly InclusionItem[];
  included: Partial<Record<string, number>> | undefined;
  /** The smallest PassBook footer the plan allows; shown as the last pair of the Brand area. */
  footer?: FooterLevel | undefined;
}) {
  const icon = GROUP_AREA[title];
  const footerIcon = rowIconFor('brand.mark', title);
  return (
    <section
      aria-label={title}
      className="@container rounded-lg border border-border bg-surface p-3 px-4"
    >
      <h3 className="mb-0.5 flex min-h-8 items-center gap-2 text-sm font-semibold text-fg-strong">
        {icon ? <RowIcon icon={icon} /> : null}
        {title}
      </h3>
      <ul
        aria-label={title}
        className="grid grid-cols-1 gap-x-10 @[35rem]:grid-cols-2 [&>li:last-child]:border-b-0 @[35rem]:[&>li:nth-last-child(2):nth-child(odd)]:border-b-0"
      >
        {rows.map((item) => {
          const off = isOffValue(item.key, item.value);
          const rowIcon = rowIconFor(item.key, title);
          const own = included?.[item.key];
          return (
            <li key={item.key} data-row-id={item.key} className={rowClass}>
              <span className={cn('flex min-w-0 items-center gap-2', off && 'text-fg-muted')}>
                {rowIcon ? <RowIcon icon={rowIcon} /> : null}
                <span className="min-w-0">{labelOf(item.key)}</span>
              </span>
              <span
                className={cn(
                  'shrink-0 text-right tabular-nums',
                  off ? 'text-fg-muted' : 'font-semibold text-fg-strong',
                )}
              >
                {own !== undefined && item.value === null
                  ? includedText(own)
                  : valueText(item.key, item.value)}
              </span>
            </li>
          );
        })}
        {footer ? (
          <li data-row-id="footer" className={rowClass}>
            <span className="flex min-w-0 items-center gap-2">
              {footerIcon ? <RowIcon icon={footerIcon} /> : null}
              <span className="min-w-0">{PLAN_COPY.footer}</span>
            </span>
            <span className="shrink-0 text-right font-semibold text-fg-strong">
              {FOOTER_SAMPLE[footer]}
            </span>
          </li>
        ) : null}
      </ul>
    </section>
  );
}
