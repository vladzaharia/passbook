import { CircleCheck } from 'lucide-react';
import { lazy, Suspense } from 'react';
import type { ValidationIssue } from '@/passkit/types.ts';
import type { Selection } from '@/shared/designer-ops/doc.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { Skeleton } from '../../../ui/index.ts';
import { useDesigner } from './context.tsx';
import { contrastWarnings } from './contrast.ts';
import type { IssueRow } from './issue-rows.tsx';
import { LoadBoundary } from './load-boundary.tsx';
import { issueTarget, platformManaged } from './targets.ts';

const IssueRows = lazy(() => import('./issue-rows.tsx').then((m) => ({ default: m.IssueRows })));

/** One bar per row while the words load, so the list does not jump. */
function IssueRowsSkeleton({ count }: { count: number }) {
  return (
    <div role="status" aria-busy className="grid gap-1">
      <span className="sr-only">Loading issues</span>
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholders
        <Skeleton key={i} className="h-12 w-full rounded-lg" />
      ))}
    </div>
  );
}

const ORDER = { error: 0, warning: 1 } as const;

/** What the dry run and the colors say, each linked to the part it is about. */
export function Issues({
  issues,
  checking,
  failed,
}: {
  issues: readonly ValidationIssue[];
  checking: boolean;
  /** The check itself failed (network, server); the list may be stale. */
  failed?: string | undefined;
}) {
  const { doc, readOnly } = useDesigner();
  // The dry run already says it; the local check only fills in while it has not answered.
  const server = issues.some(
    (i) => i.code === 'COLOR_CONTRAST' && /^(foreground|label)Color$/.test(i.path ?? ''),
  );
  const rows: IssueRow[] = [
    ...issues
      .filter((i) => i.severity !== 'info')
      .map((i, n) => ({
        id: `${i.code}:${i.path ?? ''}:${n}`,
        severity: i.severity as 'error' | 'warning',
        issue: i,
        target: issueTarget(i, doc),
        managed: platformManaged(i),
        ...(i.code === 'POSTER_FALLBACK'
          ? { fix: { label: 'Add Generic layout', op: { op: 'poster-repair' } as Op } }
          : {}),
      })),
    ...(server ? [] : contrastWarnings(doc.passJson)).map((w) => ({
      id: `contrast:${w.key}`,
      severity: 'warning' as const,
      message: w.message,
      target: { section: 'colors' } as Selection,
    })),
  ].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const errors = rows.filter((r) => r.severity === 'error').length;
  return (
    <section aria-label="Issues" className="grid gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-fg-strong">
        Issues
        <span className="text-xs font-normal text-fg-muted" role="status">
          {checking
            ? 'Checking'
            : errors > 0
              ? `${errors} to fix`
              : rows.length > 0
                ? `${rows.length} to review`
                : 'None'}
        </span>
      </h2>
      {failed ? (
        <p role="alert" className="text-xs text-danger">
          {failed}
        </p>
      ) : null}
      {rows.length === 0 && !checking && !failed ? (
        readOnly ? null : (
          <p className="flex items-center gap-2 text-sm text-fg-muted">
            <CircleCheck aria-hidden className="size-4 text-success" />
            Ready to save.
          </p>
        )
      ) : (
        <LoadBoundary label="Issues">
          <Suspense fallback={<IssueRowsSkeleton count={rows.length} />}>
            {rows.length > 0 ? <IssueRows rows={rows} /> : <ul className="grid gap-1" />}
          </Suspense>
        </LoadBoundary>
      )}
    </section>
  );
}
