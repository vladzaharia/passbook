import { Link } from '@tanstack/react-router';
import { Upload } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import type { TemplateSummaryDto } from '@/shared/contracts/templates.ts';
import { pluralize } from '@/web/lib/format.ts';
import { QueryFailed } from '@/web/ui/query-failed.tsx';
import { useArrivalMode } from '../../lib/motion.ts';
import { useOrgScope } from '../../lib/org-filter.tsx';
import { Buddy, Button, FilterBar, PageHeader, StateView } from '../../ui/index.ts';
import { DescribeLink } from '../assistant/describe-link.tsx';
import { TemplateGallerySkeleton } from '../templates/gallery.tsx';
import { useBlueprints } from './api.ts';
import { BlueprintTile } from './blueprint-tile.tsx';
import { entriesOf, groupEntries, matches, matchIndex } from './gallery-model.ts';
import { UseBlueprintDialog } from './use-dialog.tsx';

const GRID = 'grid grid-cols-2 gap-3 sm:gap-4 max-sm:[&>:last-child:nth-child(odd)]:col-span-2';

const MD = ['', '', 'md:grid-cols-2', 'md:grid-cols-3'] as const;
const XL = ['', '', 'xl:grid-cols-2', 'xl:grid-cols-3', 'xl:grid-cols-4'] as const;

/** Columns for a row count: all tiles in one row when they fit, else the fewest empty cells, wider on ties. */
function columnsFor(count: number, max: number): number {
  if (count <= max) return Math.max(count, 2);
  let best = max;
  for (let c = max - 1; c >= 2; c--)
    if ((c - (count % c)) % c < (best - (count % best)) % best) best = c;
  return best;
}

/** md and lg share a width class (lg has the sidebar), so columns never shrink as the screen grows. */
export function gridFor(count: number): string {
  return `${GRID} ${MD[columnsFor(count, 3)]} ${XL[columnsFor(count, 4)]}`;
}

/**
 * Platform designs to start from, grouped by the job they do. Read only: Use makes a tracked
 * template in an org. The buddy sits on the search field, and is sorry when nothing matches.
 */
export function BlueprintsPage() {
  const list = useBlueprints();
  const { orgId, membership } = useOrgScope();
  const canUpload = membership?.capabilities.includes('templates:author') ?? false;
  const [query, setQuery] = useState('');
  const asked = useDeferredValue(query);
  const entries = useMemo(() => entriesOf(list.data?.items ?? []), [list.data]);
  const shown = useMemo(() => entries.filter((e) => matches(e, asked)), [entries, asked]);
  const groups = useMemo(() => groupEntries(shown), [shown]);
  const arrival = useArrivalMode(list.isPending);
  const [using, setUsing] = useState<TemplateSummaryDto | null>(null);
  const none = entries.length > 0 && shown.length === 0;
  let index = 0;
  return (
    <>
      <PageHeader
        title="Blueprints"
        actions={
          canUpload ? (
            <>
              <DescribeLink />
              <Button asChild variant="outline" iconStart={<Upload aria-hidden />}>
                <Link to="/admin/templates/upload" search={{ orgId }}>
                  Upload template
                </Link>
              </Button>
            </>
          ) : undefined
        }
      />
      {list.isError ? (
        <QueryFailed error={list.error} subject="Blueprints" onRetry={() => list.refetch()} />
      ) : list.isPending ? (
        <TemplateGallerySkeleton cards={7} />
      ) : entries.length === 0 ? (
        <StateView size="panel" art="template" title="No blueprints" />
      ) : (
        <>
          <div
            data-art-host=""
            data-tour="bp-search"
            className="wl-buddy-room relative mb-6 pt-2 sm:w-72"
          >
            <Buddy
              size="sm"
              at="end"
              mood={none ? 'sad' : 'happy'}
              scene={none ? 'sorry' : 'peek'}
            />
            <FilterBar
              className="mb-0"
              filters={[]}
              onClear={() => setQuery('')}
              search={{ value: query, onChange: setQuery, placeholder: 'Search blueprints' }}
            />
          </div>
          <p role="status" className="sr-only">
            {pluralize(shown.length, 'tile')}
          </p>
          {none ? (
            <StateView size="inline" art="template" title="No blueprints match" />
          ) : (
            <div className="grid gap-8">
              {groups.map((g) => (
                <section key={g.id} aria-labelledby={`bp-group-${g.id}`}>
                  <h2
                    id={`bp-group-${g.id}`}
                    data-tour={g.id === groups[0]?.id ? 'bp-group' : undefined}
                    className="mb-3 flex items-baseline gap-2 text-sm font-semibold text-fg-strong"
                  >
                    {g.label}
                    <span className="text-xs font-normal text-fg-muted">{g.entries.length}</span>
                  </h2>
                  <ul aria-label={g.label} className={`wl-dim ${gridFor(g.entries.length)}`}>
                    {g.entries.map((entry) => (
                      <BlueprintTile
                        key={entry.id}
                        entry={entry}
                        index={index++}
                        rise={arrival === 'rise'}
                        match={matchIndex(entry, asked)}
                        onUse={setUsing}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {using ? (
        <UseBlueprintDialog
          key={using.id}
          blueprint={using}
          open
          onOpenChange={(open) => !open && setUsing(null)}
        />
      ) : null}
    </>
  );
}
