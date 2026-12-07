import { Diamond } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { scanLine } from '../../../shared/copy/scan-line.ts';
import type { IdentifyResult } from '../machine/identify-state.ts';
import { ActionButton } from '../ui/action-button.tsx';
import { sessionTime } from '../ui/session-time.ts';
import { LOOK_COPY, type LookPass } from './look-copy.ts';
import type { LocalNote } from './use-quick-note.ts';
import './look.css';

type Record = NonNullable<IdentifyResult['record']>;

/** One neutral fact: a label, and a value when there is one. Never a warning. */
export function FactRow({ label, value }: { label: string; value?: ReactNode }) {
  return (
    <div className="scan-look-fact">
      <span>{label}</span>
      {value ? <b>{value}</b> : null}
    </div>
  );
}

/** What a pass says now, as facts: in or not today, a live code that was not used. */
function factsOf(pass: LookPass): ReactNode[] {
  const copy = SCAN_IDENTIFY_COPY.facts;
  const rows: ReactNode[] = [];
  if (pass.status === 'active')
    rows.push(
      <FactRow
        key="in"
        label={
          pass.inNow
            ? scanLine(copy.inNow, { time: sessionTime(pass.inNow.since) })
            : copy.notInToday
        }
      />,
    );
  if (pass.liveCode) {
    rows.push(<FactRow key="live" label={copy.liveCode} />);
    rows.push(<FactRow key="unused" label={copy.codeNotUsed} />);
  }
  return rows;
}

/** One pass: title, a status chip, its facts, and its own Check in when the record has several. */
export function PassRow({
  pass,
  onCheckIn,
}: {
  pass: LookPass;
  /** Given when this row carries its own button. */
  onCheckIn?: (() => void) | undefined;
}) {
  const action = pass.actions[0];
  const copy = SCAN_IDENTIFY_COPY.result;
  return (
    <li className="scan-look-pass" data-status={pass.status} data-testid="scan-look-pass">
      <div className="scan-look-pass-head">
        <span className="scan-look-pass-title" dir="auto">
          {pass.title}
        </span>
        <span className="scan-look-chip" data-status={pass.status}>
          {LOOK_COPY.status[pass.status]}
        </span>
      </div>
      {factsOf(pass)}
      {onCheckIn && action?.allowed ? (
        <ActionButton
          variant={pass.inNow ? 'gray' : 'filled'}
          data-testid="scan-look-pass-checkin"
          onClick={onCheckIn}
        >
          {pass.inNow ? copy.checkInAgain : copy.checkInNow}
        </ActionButton>
      ) : null}
    </li>
  );
}

/** The last scans on the record, newest first: a kind mark, what was done, where and when. */
export function IdentityRecent({ recent }: { recent: Record['recent'] }) {
  if (recent.length === 0) return null;
  return (
    <section className="scan-look-sect" aria-label={LOOK_COPY.recent}>
      <h2>{LOOK_COPY.recent}</h2>
      <ul>
        {recent.map((row) => (
          <li key={row.scanId} className="scan-look-recent" data-outcome={row.outcome}>
            <span className="scan-look-kind" aria-hidden>
              {row.outcome === 'refused' ? '×' : '✓'}
            </span>
            <span>
              {row.actionLabel}
              <small>
                {row.scannerName} · {sessionTime(row.at)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The notes the server sent (Desk and up; absent otherwise), newest first, and a count of the rest. */
export function IdentityNotes({
  notes,
  local,
}: {
  notes: NonNullable<Record['notes']> | undefined;
  /** Notes written on this record just now; an offline one waits to send. Only Desk and up see saved ones. */
  local: readonly LocalNote[];
}) {
  const shown = local.filter((n) => n.offline || notes);
  if (!notes && shown.length === 0) return null;
  const rest = notes ? notes.total - notes.items.length : 0;
  return (
    <section className="scan-look-sect" aria-label={LOOK_COPY.notes}>
      <h2>{LOOK_COPY.notes}</h2>
      <ul>
        {shown.map((note) => (
          <li
            key={note.id}
            className="scan-look-note"
            data-new=""
            data-pending={note.offline || undefined}
          >
            <span dir="auto">{note.body}</span>
            <small>
              {note.offline ? SCAN_IDENTIFY_COPY.notes.pending : SCAN_IDENTIFY_COPY.notes.saved}
            </small>
          </li>
        ))}
        {notes?.items.map((note) => (
          <li key={note.id} className="scan-look-note">
            <span dir="auto">{note.body}</span>
            <small>
              {note.by} · {sessionTime(note.at)}
            </small>
          </li>
        ))}
      </ul>
      {rest > 0 ? (
        <p className="scan-look-more">{scanLine(LOOK_COPY.moreNotes, { n: rest })}</p>
      ) : null}
    </section>
  );
}

let returnTo: HTMLElement | null = null;

/** The hatch header: "not a verdict", with the diamond and the time of the look. */
export function IdentifyHeader({ at, title }: { at: number; title?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Move focus to the card when it opens; give it back to what had it (the mode toggle) on Done.
    const from = document.activeElement;
    const back = from instanceof HTMLElement && !from.closest('.scan-look') ? from : returnTo;
    returnTo = back;
    heading.current?.focus({ preventScroll: true });
    return () => {
      queueMicrotask(() => {
        if (document.querySelector('.scan-look')) return;
        if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
        returnTo = null;
      });
    };
  }, []);
  return (
    <header className="scan-look-head">
      <Diamond aria-hidden size={16} />
      <h1 id="scan-look-heading" ref={heading} tabIndex={-1}>
        {title ?? SCAN_IDENTIFY_COPY.result.title}
      </h1>
      <time>{sessionTime(at)}</time>
    </header>
  );
}
