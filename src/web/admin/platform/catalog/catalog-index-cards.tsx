import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatMinor } from '@/shared/catalog/format.ts';
import type { CatalogVersionListSchema } from '@/shared/contracts/index.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatDateTime, formatDay, pluralize } from '@/web/lib/format.ts';
import { Badge, CARD_SURFACE, ListRows, Skeleton } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
import { matrixPlans } from './matrix-model.ts';
import { usePublishDiff } from './publish-queries.ts';
import { type CatalogDraft, useCatalogVersion } from './queries.ts';

export type VersionItem = (typeof CatalogVersionListSchema)['_output']['items'][number];

const LINK =
  'group block cursor-pointer wl-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

function VersionLink({
  version,
  className,
  children,
}: {
  version: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      to="/admin/platform/catalog/$versionId"
      params={{ versionId: String(version) }}
      className={cn(LINK, className)}
    >
      {children}
    </Link>
  );
}

const Chevron = () => (
  <ChevronRight
    aria-hidden
    className="size-5 shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-fg-strong motion-reduce:transition-none"
  />
);

export function DraftCard({ item }: { item: VersionItem }) {
  const diff = usePublishDiff(item.version, true);
  return (
    <VersionLink
      version={item.version}
      className={cn(
        CARD_SURFACE,
        'flex items-center gap-3 border-warning-border bg-warning-subtle px-5 py-4 hover:border-warning',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-base font-semibold text-fg-strong">Version {item.version}</span>
          <Badge tone="warning">Draft</Badge>
          {diff.data ? (
            <span className="text-sm text-fg-muted">
              {pluralize(diff.data.changes.length, 'change')}
            </span>
          ) : null}
        </div>
        <p className="text-sm text-fg-muted">Started {formatDay(item.createdAt)}</p>
      </div>
      <Chevron />
    </VersionLink>
  );
}

const STRIP = 'grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6';
const CELL = 'flex min-h-[4.5rem] flex-col gap-1 rounded-md border border-border bg-surface p-3';

function PlanStrip({ version }: { version: number }) {
  const detail = useCatalogVersion(version);
  if (detail.isError) return null;
  if (!detail.data)
    return (
      <div role="status" className={cn(STRIP, 'mt-4')}>
        <span className="sr-only">Loading plans</span>
        {Array.from({ length: 6 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
          <Skeleton key={i} className="min-h-[4.5rem]" />
        ))}
      </div>
    );
  return <PlanCells draft={detail.data} />;
}

function priceOf(p: CatalogDraft['plans'][number]): string | null {
  if (p.quoted) return 'Contact us';
  return p.monthlyMinor === null ? null : `${formatMinor(p.monthlyMinor)} a month`;
}

function PlanCells({ draft }: { draft: CatalogDraft }) {
  const ladder = matrixPlans(draft);
  const byId = new Map(draft.plans.map((p) => [p.id, p]));
  return (
    <ul className={cn(STRIP, 'mt-4')} aria-label="Plans">
      {ladder.map((p) => {
        const price = priceOf(byId.get(p.id) as CatalogDraft['plans'][number]);
        return (
          <li key={p.id} className={CELL}>
            <span className="flex min-w-0 items-center gap-2">
              <PlanIcon id={p.iconId} className="size-5" />
              <span className="truncate text-sm font-medium text-fg-strong">{p.name}</span>
            </span>
            {price ? <span className="text-xs text-fg-muted tabular-nums">{price}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

export function LiveCard({ item }: { item: VersionItem }) {
  return (
    <VersionLink
      version={item.version}
      className={cn(CARD_SURFACE, 'border-success-border p-5 hover:border-success')}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-xl font-semibold text-fg-strong">Version {item.version}</span>
            <Badge tone="success">Live</Badge>
          </div>
          <p className="text-sm text-fg-muted">
            Published {formatDateTime(item.publishedAt ?? item.createdAt)}
          </p>
        </div>
        <Chevron />
      </div>
      <PlanStrip version={item.version} />
    </VersionLink>
  );
}

export function EarlierVersions({ items }: { items: readonly VersionItem[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-fg-strong">Earlier versions</h2>
      <ListRows label="Earlier versions" className={cn(CARD_SURFACE, 'overflow-hidden')}>
        {items.map((v) => (
          <li key={v.version}>
            <VersionLink
              version={v.version}
              className="flex min-h-12 items-center gap-3 px-4 py-3 hover:bg-state-hover-tint focus-visible:-outline-offset-2"
            >
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg-strong">
                Version {v.version}
              </span>
              <span className="text-sm text-fg-muted">
                {formatDay(v.publishedAt ?? v.createdAt)}
              </span>
              <Chevron />
            </VersionLink>
          </li>
        ))}
      </ListRows>
    </section>
  );
}
