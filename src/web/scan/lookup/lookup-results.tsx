import { ChevronRight, Search, UserRound } from 'lucide-react';
import type { z } from 'zod';
import type { ScanLookupResultSchema } from '../../../shared/contracts/scan-session.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import { pluralize } from '../../lib/format.ts';
import { Button } from '../../ui/button.tsx';

export function LookupResults({
  result,
  busy,
  query,
  onPick,
  onCheckIn,
  pending = null,
  reentry = false,
  tray = false,
}: {
  result: z.infer<typeof ScanLookupResultSchema> | null;
  busy: boolean;
  query: string;
  onPick: (id: string) => void;
  /** Handheld: a trailing button checks the person in without the confirm view. */
  onCheckIn?: ((id: string) => void) | undefined;
  /** The pass being checked in: its button spins, the others wait. */
  pending?: string | null;
  /** The event lets a guest who is in go out and back. */
  reentry?: boolean;
  /** In the Enter code tray: no hint under the field, one line when nothing matches. */
  tray?: boolean;
}) {
  return (
    <div className="scan-lookup-results" aria-busy={busy}>
      <p className="sr-only" role="status">
        {busy ? 'Searching…' : result ? `${pluralize(result.items.length, 'result')}.` : ''}
      </p>
      {result?.items.map((row) => {
        const states = [
          row.channelsOff ? 'Off' : null,
          row.status !== 'active' ? row.status : row.doorState === 'in' ? 'In' : null,
        ].filter(Boolean);
        const verb =
          row.status !== 'active'
            ? null
            : row.doorState !== 'in'
              ? 'Check in'
              : reentry
                ? 'Check out'
                : null;
        return (
          <div className="scan-lookup-item" key={row.passId}>
            <button
              className="scan-lookup-row"
              type="button"
              data-lookup-result
              onClick={() => onPick(row.passId)}
            >
              {row.photoUrl ? (
                <img src={row.photoUrl} alt="" className="scan-lookup-avatar" />
              ) : (
                <span className="scan-lookup-avatar">
                  <UserRound size={20} aria-hidden />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-fg-strong">{row.title}</span>{' '}
                <span className="block text-sm text-fg-muted">
                  {[row.subtitle, row.templateName].filter(Boolean).join(' · ')}
                </span>{' '}
                {row.maskedEmail ? (
                  <span className="block text-xs text-fg-muted">{row.maskedEmail}</span>
                ) : null}
              </span>
              {states.length ? (
                <span className="scan-lookup-status">{states.join(' · ')}</span>
              ) : null}
              <ChevronRight size={16} aria-hidden />
            </button>
            {onCheckIn && verb ? (
              <Button
                className="scan-lookup-go"
                aria-label={`${verb} ${row.title}`}
                size="lg"
                loading={pending === row.passId}
                disabled={pending !== null}
                onClick={() => onCheckIn(row.passId)}
              >
                {verb}
              </Button>
            ) : null}
          </div>
        );
      })}
      {tray && result && !result.items.length && !busy ? (
        <p className="scan-code-note">{SCAN_TRAY_COPY.noMatches}</p>
      ) : null}
      {!tray && result && !result.items.length && !busy ? (
        <div className="scan-lookup-empty">
          <Search size={32} aria-hidden />
          <p className="font-semibold">No matches</p>
          <p>Check the spelling, or use the full email.</p>
        </div>
      ) : null}
      {!tray && !result && !busy && query.includes('@') ? (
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
