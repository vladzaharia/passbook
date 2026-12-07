import { Check } from 'lucide-react';
import { scanLine } from '../../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Button } from '../../../ui/button.tsx';
import { sessionTime } from '../../ui/session-time.ts';
import { keyLabel } from '../keys.ts';
import { type SearchResult, statePill } from '../lists/search-results.tsx';
import { Kbd } from '../workspace/command-field.tsx';
import { RecordIdentity } from './record-identity.tsx';
import type { Presence } from './record-model.ts';
import './record-keys.css';

type Row = SearchResult['items'][number];
const R = OPERATOR_COPY.record;

/**
 * A highlighted search hit, drawn from the search row. Nothing is asked of the server: a resolve
 * shows up as a live row on monitors, and arrowing through eight hits is not eight lookups.
 */
export function RecordPreview({
  row,
  timeZone,
  onOpen,
  onCheckIn,
}: {
  row: Row;
  timeZone: string | undefined;
  onOpen: () => void;
  /** Absent in Look up, which acts on no one: the button is not there. */
  onCheckIn?: (() => void) | undefined;
}) {
  const checkable = row.status === 'active' && row.doorState !== 'in';
  const pill = statePill(row, timeZone);
  const presence: Presence | null = row.doorState
    ? {
        state: row.doorState,
        line: row.lastScanAt
          ? scanLine(R.since, { time: sessionTime(row.lastScanAt, timeZone) })
          : null,
      }
    : null;
  return (
    <div className="op-rec-wrap">
      <article className="op-rec" data-tone="preview" data-source="preview" data-testid="op-record">
        <RecordIdentity
          who={{
            name: row.title,
            meta:
              [row.templateName, row.subtitle, row.maskedEmail].filter(Boolean).join(' · ') || null,
            chips:
              pill && row.status !== 'active'
                ? [{ id: 'state', text: pill.text, tone: 'neutral', icon: null }]
                : [],
            photoUrl: row.photoUrl,
            photoAlt: row.title,
          }}
          presence={row.status === 'active' ? presence : null}
          photo={null}
        />
        <div className="op-actions" data-testid="op-preview-actions">
          {checkable && onCheckIn ? (
            <Button
              variant="primary"
              data-primary
              data-command="check-in-row"
              iconStart={<Check aria-hidden />}
              aria-keyshortcuts="Meta+Enter Control+Enter"
              onClick={onCheckIn}
            >
              {R.checkIn}
              <span className="op-keycap" aria-hidden>
                <Kbd>{keyLabel('⌘↵')}</Kbd>
              </span>
            </Button>
          ) : null}
          <Button variant="outline" data-command="open" aria-keyshortcuts="Enter" onClick={onOpen}>
            {OPERATOR_COPY.idle.open}
            <span className="op-keycap" aria-hidden>
              <Kbd>↵</Kbd>
            </span>
          </Button>
        </div>
      </article>
    </div>
  );
}
