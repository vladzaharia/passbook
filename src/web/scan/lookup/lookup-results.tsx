import { ChevronRight } from 'lucide-react';
import type { z } from 'zod';
import type { ScanLookupResultSchema } from '../../../shared/contracts/scan-session.ts';
import { pluralize } from '../../lib/format.ts';
import { EntityAvatar } from '../../ui/avatar.tsx';
import { Button } from '../../ui/button.tsx';
import { StateView } from '../../ui/state-view.tsx';
import { StatusPill } from '../../ui/status-pill.tsx';

type Row = z.infer<typeof ScanLookupResultSchema>['items'][number];

function Pill({ row }: { row: Row }) {
  if (row.status !== 'active') return <StatusPill status={row.status} />;
  if (row.doorState === 'in') return <StatusPill status="scan_done">In</StatusPill>;
  if (row.channelsOff) return <StatusPill status="disabled">Off</StatusPill>;
  return <StatusPill status="active" />;
}

export function LookupResults({
  result,
  busy,
  query,
  onPick,
  onClear,
}: {
  result: z.infer<typeof ScanLookupResultSchema> | null;
  busy: boolean;
  query: string;
  onPick: (id: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="scan-lookup-results" aria-busy={busy}>
      <p className="sr-only" role="status">
        {busy ? 'Searching…' : result ? `${pluralize(result.items.length, 'result')}.` : ''}
      </p>
      {result?.items.map((row) => (
        <button
          className="scan-lookup-row"
          type="button"
          key={row.passId}
          data-lookup-result
          onClick={() => onPick(row.passId)}
        >
          {row.photoUrl ? (
            <img src={row.photoUrl} alt="" className="scan-lookup-avatar" />
          ) : (
            <EntityAvatar kind="user" id={row.passId} name={row.title} size={40} />
          )}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold text-fg-strong">{row.title}</span>{' '}
            <span className="block truncate text-sm text-fg-muted">
              {[row.subtitle, row.templateName].filter(Boolean).join(' · ')}
            </span>{' '}
            {row.maskedEmail ? (
              <span className="block truncate text-xs text-fg-muted">{row.maskedEmail}</span>
            ) : null}
          </span>
          <Pill row={row} />
          <ChevronRight size={16} aria-hidden />
        </button>
      ))}
      {result && !result.items.length && !busy ? (
        <StateView
          size="inline"
          state="filtered"
          art="people"
          title="No matches"
          action={
            <Button variant="outline" onClick={onClear}>
              Clear
            </Button>
          }
        />
      ) : null}
      {!result && !busy && query.includes('@') ? (
        <p className="text-sm text-fg-muted">Use the full email address.</p>
      ) : null}
      {result?.more ? (
        <p className="py-3 text-sm text-fg-muted">
          Showing 10 matches. Keep typing to narrow the list.
        </p>
      ) : null}
    </div>
  );
}
