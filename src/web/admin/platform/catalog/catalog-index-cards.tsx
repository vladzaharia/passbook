import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatMinor } from '@/shared/catalog/format.ts';
import type { CatalogVersionListSchema } from '@/shared/contracts/index.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatDateTime, formatDay, pluralize } from '@/web/lib/format.ts';
import { Badge, CARD_SURFACE, ListRows, Skeleton } from '@/web/ui/index.ts';
import { PlanIcon } from '@/web/ui/plan-icon.tsx';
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

const CARD =
  'group relative wl-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus';
const TITLE_LINK =
  "cursor-pointer after:absolute after:inset-0 after:content-[''] focus-visible:outline-none";

const Chevron = () => (
  <ChevronRight
    aria-hidden
    className="size-5 shrink-0 text-fg-subtle transition-transform group-hover:translate-x-0.5 group-hover:text-fg-strong motion-reduce:transition-none"
  />
);

export function DraftCard({ item }: { item: VersionItem }) {
  const diff = usePublishDiff(item.version, true);
  return (
    <div
      className={cn(
        CARD_SURFACE,
        CARD,
        'flex items-center gap-3 border-warning-border bg-warning-subtle px-5 py-4 hover:border-warning',
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <VersionLink
            version={item.version}
            className={cn(TITLE_LINK, 'text-base font-semibold text-fg-strong')}
          >
            Version {item.version}
          </VersionLink>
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
    </div>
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
  const ladder = draft.plans
    .filter((p) => p.rank !== null)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
  return (
    <ul className={cn(STRIP, 'mt-4')} aria-label="Plans">
      {ladder.map((p) => {
        const price = priceOf(p);
        return (
          <li key={p.id} className={CELL}>
            <span className="flex min-w-0 items-center gap-2">
              <PlanIcon id={p.iconKey ?? p.id} className="size-5" />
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
    <div className={cn(CARD_SURFACE, CARD, 'border-success-border p-5 hover:border-success')}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <VersionLink
              version={item.version}
              className={cn(TITLE_LINK, 'text-xl font-semibold text-fg-strong')}
            >
              Version {item.version}
            </VersionLink>
            <Badge tone="success">Live</Badge>
          </div>
          <p className="text-sm text-fg-muted">
            Published {formatDateTime(item.publishedAt ?? item.createdAt)}
          </p>
        </div>
        <Chevron />
      </div>
      <PlanStrip version={item.version} />
    </div>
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
