import { Minus, Undo2 } from 'lucide-react';
import type { AssuranceFactor } from '../../../shared/contracts/assurance.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { CredentialChip } from '../../ui/credential-chip.tsx';
import { VerdictGlyph } from '../result/verdict-glyph.tsx';

export type StripKind = 'ok' | 'heads_up' | 'refused' | 'system';

export interface StripEntry {
  kind: StripKind;
  /** The holder or the system headline. */
  title: string;
  /** Time, place, staff: "6:42 PM". */
  meta: string;
  undoable?: boolean;
  /** Offline with scans saved: the strip is the queue line and View opens the queue. */
  view?: boolean;
  icon?: 'offline';
  /** How the holder presented: one chip, the credential type. */
  credential?: AssuranceFactor;
}

/** The dock's strip: 44 px on a handheld (the name over its meta), 48 on a tablet. It always holds its box: an empty strip shows a muted dash. */
export function LastScanStrip({
  entry,
  onOpen,
  onUndo,
  onView,
}: {
  entry: StripEntry | null;
  onOpen?: () => void;
  onUndo?: () => void;
  onView?: () => void;
}) {
  const kind = entry?.icon === 'offline' ? 'system' : entry?.kind;
  return (
    <div className="scan-dock-strip" data-testid="scan-last">
      <button
        type="button"
        className="scan-strip-main"
        onClick={entry?.view ? onView : onOpen}
        aria-label={
          entry?.view
            ? `${entry.title}. ${entry.meta}`
            : entry
              ? `Last scan: ${entry.title} ${entry.meta}. Open details`
              : `${SCAN_HANDHELD_COPY.noScansYet}. Open recent scans`
        }
      >
        <span aria-hidden className="scan-strip-disc" data-kind={kind}>
          {kind ? <VerdictGlyph kind={kind} size="disc" /> : <Minus size={16} strokeWidth={2} />}
        </span>
        <span aria-hidden className="scan-strip-text">
          <span className="scan-strip-title" dir="auto">
            {entry ? entry.title : SCAN_HANDHELD_COPY.noScansYet}
          </span>
          {entry ? (
            <>
              {' '}
              <span className="scan-strip-meta">{entry.meta}</span>
            </>
          ) : null}
        </span>
        {entry?.credential ? (
          <CredentialChip kind={entry.credential} compact className="scan-strip-cred" />
        ) : null}
      </button>
      {entry?.view ? (
        <button
          type="button"
          className="scan-strip-view"
          data-testid="scan-queue-view"
          onClick={onView}
        >
          {SCAN_HANDHELD_COPY.queue.view}
        </button>
      ) : null}
      {entry?.undoable ? (
        <button type="button" className="scan-strip-undo" onClick={onUndo}>
          <Undo2 aria-hidden size={18} className="scan-strip-undo-icon" />
          Undo
        </button>
      ) : null}
    </div>
  );
}
