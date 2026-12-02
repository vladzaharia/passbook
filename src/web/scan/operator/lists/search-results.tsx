import { Search } from 'lucide-react';
import type { z } from 'zod';
import type { ScanLookupResultSchema } from '../../../../shared/contracts/scan-session.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { sessionTime } from '../../ui/session-time.ts';
import { spokenKeys } from '../keys.ts';
import { useCurrentInputMode } from '../workspace/input-mode.ts';
import { ListEmpty } from './list-empty.tsx';
import { Matched } from './match-highlight.tsx';
import { PersonAvatar } from './person-avatar.tsx';
import './lists.css';

export type SearchResult = z.infer<typeof ScanLookupResultSchema>;
type Row = SearchResult['items'][number];
const S = OPERATOR_COPY.search;

export const RESULT_LIST_ID = 'op-results';
export const resultId = (index: number) => `op-result-${index}`;

/** The pill that tells where they are now: In 6:41 PM, Out 5:12 PM, or why they cannot be let in. */
export function statePill(row: Row, timeZone?: string): { text: string; tone: string } | null {
  if (row.status !== 'active')
    return {
      text: S[
        row.status === 'voided' ? 'voided' : row.status === 'removed' ? 'removed' : 'expired'
      ],
      tone: 'muted',
    };
  if (!row.doorState) return null;
  const at = row.lastScanAt ? ` ${sessionTime(row.lastScanAt, timeZone)}` : '';
  return row.doorState === 'in'
    ? { text: `${S.in}${at}`, tone: 'success' }
    : { text: `${S.out}${at}`, tone: 'neutral' };
}

export const CHECK_HINT_ID = 'op-check-hint';

/** What ⌘↵ does, spoken: "Check in: Command Enter". */
const checkHint = () =>
  OPERATOR_COPY.keysFor
    .replace('{label}', OPERATOR_COPY.record.checkIn)
    .replace('{keys}', spokenKeys('⌘↵'));

export const resultsLine = (n: number) =>
  (n === 1 ? S.results.one : S.results.other).replace('{n}', String(n));

/** Up to 10 people. The field keeps focus; the highlight is `aria-activedescendant`. */
export function SearchResults({
  result,
  busy,
  missed = false,
  highlight,
  hint,
  error,
  wait,
  timeZone,
  query = '',
  onOpen,
  onCheckIn,
}: {
  result: SearchResult | null;
  busy: boolean;
  /** Enter on a code or name found nothing to open. */
  missed?: boolean;
  highlight: number;
  hint: string | null;
  error: string;
  wait: number;
  timeZone?: string | undefined;
  /** The field's text, for the match highlight in keys mode. */
  query?: string;
  /** `key` is the tapped row's, in touch: a tap does not focus it, and Back returns to it. */
  onOpen: (passId: string, key?: string) => void;
  /** A row that can be let in gets a Check in: a button in touch, a hover and highlight slot in keys. */
  onCheckIn?: (passId: string, key?: string) => void;
}) {
  const items = result?.items ?? [];
  const touch = useCurrentInputMode() === 'touch';
  return (
    <section className="op-list" aria-label={S.label} aria-busy={busy}>
      <p className="sr-only" role="status">
        {result && !busy ? `${resultsLine(items.length)}.` : ''}
      </p>
      {touch ? null : (
        <span id={CHECK_HINT_ID} hidden>
          {checkHint()}
        </span>
      )}
      {touch ? null : (
        <div className="op-list-head">
          <span>{result ? resultsLine(items.length) : (hint ?? '')}</span>
        </div>
      )}
      <div className="op-list-scroll">
        {error ? (
          <p role="alert" className="op-list-note" data-tone="no">
            {error}
          </p>
        ) : null}
        {wait > 0 ? (
          <p role="status" className="op-list-note">
            {S.wait.replace('{n}', String(wait))}
          </p>
        ) : null}
        {touch ? (
          // biome-ignore lint/a11y/noRedundantRoles: list-style none drops the list in Safari
          <ul id={RESULT_LIST_ID} role="list" aria-label={S.people} className="op-rows">
            {items.map((row) => {
              const pill = statePill(row, timeZone);
              const name = row.title;
              const meta = [row.templateName, row.maskedEmail].filter(Boolean).join(' · ');
              const checkable = row.status === 'active' && row.doorState !== 'in';
              return (
                <li
                  key={row.passId}
                  className="op-row op-result"
                  data-row-key={`sr-${row.passId}`}
                  data-muted={row.status !== 'active' || undefined}
                  data-testid="op-result"
                >
                  <button
                    type="button"
                    className="op-row-main"
                    data-roving
                    onClick={() => onOpen(row.passId, `sr-${row.passId}`)}
                  >
                    <PersonAvatar name={name} photoUrl={row.photoUrl} />
                    <span className="op-row-text">
                      <span className="op-row-title" title={name}>
                        {name}
                      </span>
                      <span className="op-row-meta">{meta}</span>
                    </span>
                    {pill && !checkable ? (
                      <span className="op-pill" data-tone={pill.tone}>
                        {pill.text}
                      </span>
                    ) : null}
                  </button>
                  {checkable && onCheckIn ? (
                    <button
                      type="button"
                      className="op-checkin"
                      aria-label={OPERATOR_COPY.input.checkInRow.replace('{name}', name)}
                      onClick={() => onCheckIn(row.passId, `sr-${row.passId}`)}
                    >
                      {OPERATOR_COPY.record.checkIn}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div id={RESULT_LIST_ID} role="listbox" aria-label={S.people} className="op-rows">
            {items.map((row, index) => {
              const pill = statePill(row, timeZone);
              const name = row.title;
              const checkable =
                onCheckIn !== undefined && row.status === 'active' && row.doorState !== 'in';
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: keys drive the options from the combobox field
                <div
                  key={row.passId}
                  id={resultId(index)}
                  role="option"
                  tabIndex={-1}
                  aria-selected={index === highlight}
                  aria-describedby={checkable ? CHECK_HINT_ID : undefined}
                  className="op-row op-result"
                  data-selected={index === highlight || undefined}
                  data-muted={row.status !== 'active' || undefined}
                  data-checkable={checkable || undefined}
                  data-testid="op-result"
                  onClick={() => onOpen(row.passId)}
                >
                  <span className="op-row-main">
                    <PersonAvatar name={name} photoUrl={row.photoUrl} />
                    <span className="op-row-text">
                      <span className="op-row-title" title={name}>
                        <Matched text={name} query={query} />
                      </span>
                      <span className="op-row-meta">
                        {row.templateName}
                        {row.maskedEmail ? ' · ' : ''}
                        {row.maskedEmail ? <Matched text={row.maskedEmail} query={query} /> : null}
                      </span>
                    </span>
                    <span className="op-row-slot">
                      {pill ? (
                        <span className="op-pill op-row-pill" data-tone={pill.tone}>
                          {pill.text}
                        </span>
                      ) : null}
                      {checkable ? (
                        <button
                          type="button"
                          className="op-row-check"
                          aria-hidden="true"
                          tabIndex={-1}
                          onClick={(event) => {
                            event.stopPropagation();
                            onCheckIn(row.passId);
                          }}
                        >
                          {OPERATOR_COPY.record.checkIn}
                        </button>
                      ) : null}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {(missed || (result && !items.length)) && !busy ? (
          touch ? (
            <div className="op-empty">
              <Search aria-hidden />
              <p className="op-empty-title">{S.none}</p>
              <p>{S.noneHint}</p>
            </div>
          ) : (
            <ListEmpty>{S.none}</ListEmpty>
          )
        ) : null}
      </div>
      {result && (touch || result.more) ? (
        <div className="op-list-foot">
          <span>{S[result.more ? 'capped' : 'showing'].replace('{n}', String(items.length))}</span>
        </div>
      ) : null}
    </section>
  );
}
