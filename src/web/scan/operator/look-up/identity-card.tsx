import { Check, FileText, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IdentifyRecord } from '../../../../shared/contracts/scan-identify.ts';
import { scanLine } from '../../../../shared/copy/scan.ts';
import { reasonHeadline } from '../../../../shared/copy/scan-headline.ts';
import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import { formatShortDate } from '../../../lib/format.ts';
import { Button } from '../../../ui/button.tsx';
import { sessionTime } from '../../ui/session-time.ts';
import { PersonAvatar } from '../lists/person-avatar.tsx';
import { Kbd } from '../workspace/command-field.tsx';
import './look-card.css';

const C = LOOK_COPY.card;
const A = LOOK_COPY.action;

/**
 * Who this is, read only. "Not checked in" is a fact and never a warning: the card has no verdict
 * colour. Check in now is the one way from here to a check in, and only when the server allows it.
 */
export function IdentityCard({
  record,
  at,
  timeZone,
  keys,
  noting,
  onCheckIn,
  onNote,
  children,
}: {
  record: IdentifyRecord;
  at: number;
  timeZone: string | undefined;
  /** A keyboard desk: the buttons show their keys. */
  keys: boolean;
  /** The note line is open: the button that opens it steps aside. */
  noting: boolean;
  onCheckIn: (passId: string) => void;
  onNote: () => void;
  children?: ReactNode;
}) {
  const { holder, passes, recent, notes } = record;
  const here = passes.find((pass) => pass.inNow)?.inNow ?? null;
  const single = passes.length === 1 ? passes[0] : undefined;
  return (
    <article className="lk-card" data-testid="look-card">
      <header className="lk-card-h">
        <Search aria-hidden />
        <span>{C.heading}</span>
        <time dateTime={new Date(at).toISOString()}>{sessionTime(at, timeZone)}</time>
      </header>
      <div className="lk-who">
        <PersonAvatar name={holder.title} photoUrl={holder.photoUrl} size="lg" />
        <div className="lk-who-text">
          <h2 className="lk-name" data-operator-heading tabIndex={-1}>
            {holder.title}
          </h2>
          {holder.subtitle ? <p className="lk-sub">{holder.subtitle}</p> : null}
        </div>
        <span className="lk-pill" data-in={here ? '' : undefined}>
          {here ? scanLine(C.inSince, { time: sessionTime(here.since, timeZone) }) : C.notIn}
        </span>
      </div>
      <div className="lk-cols">
        <section aria-label={C.status}>
          <h3 className="lk-h">{C.status}</h3>
          <ul className="lk-facts">
            {passes.map((pass) => {
              const action = pass.actions[0];
              return (
                <li key={pass.passId} className="lk-fact" data-testid="look-pass">
                  <span className="lk-fact-text">
                    <b>{pass.title}</b>
                    <span className="lk-fact-sub">{LOOK_COPY.pass[pass.status]}</span>
                    {action && !action.allowed && action.reason ? (
                      <small>{reasonHeadline(action.reason)}</small>
                    ) : null}
                  </span>
                  {pass.validity.until ? (
                    <span className="lk-fact-end">
                      {scanLine(C.until, { date: formatShortDate(pass.validity.until) })}
                    </span>
                  ) : null}
                  {single || !action?.allowed ? null : (
                    <Button
                      variant="outline"
                      size="sm"
                      data-look-check
                      onClick={() => onCheckIn(pass.passId)}
                    >
                      {A.checkIn}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
        <section aria-label={C.recent}>
          <h3 className="lk-h">{C.recent}</h3>
          {recent.length ? (
            <ul className="lk-facts">
              {recent.map((row) => (
                <li key={row.scanId} className="lk-fact" data-tone={row.outcome}>
                  <span className="lk-fact-text">
                    <b>{row.actionLabel}</b>
                    <span className="lk-fact-sub">{row.scannerName}</span>
                  </span>
                  <span className="lk-fact-end">{sessionTime(row.at, timeZone)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="lk-none">{C.noRecent}</p>
          )}
        </section>
      </div>
      {notes?.items.length ? (
        <ul className="lk-notes" aria-label={C.notes}>
          {notes.items.map((note) => (
            <li key={note.id} className="lk-note-row">
              <span>{note.body}</span>
              <small>{note.by}</small>
            </li>
          ))}
          {notes.total > notes.items.length ? (
            <li className="lk-none">
              {scanLine(C.moreNotes, { n: notes.total - notes.items.length })}
            </li>
          ) : null}
        </ul>
      ) : null}
      <div className="lk-actions">
        {single?.actions[0]?.allowed ? (
          <Button
            variant="primary"
            data-primary
            iconStart={<Check aria-hidden />}
            aria-keyshortcuts="Enter"
            onClick={() => onCheckIn(single.passId)}
          >
            {A.checkIn}
            {keys ? <Kbd>↵</Kbd> : null}
          </Button>
        ) : null}
        {noting ? null : (
          <Button
            variant="outline"
            iconStart={<FileText aria-hidden />}
            aria-keyshortcuts="N"
            data-testid="look-add-note"
            onClick={onNote}
          >
            {A.addNote}
            {keys ? <Kbd>N</Kbd> : null}
          </Button>
        )}
      </div>
      {children}
    </article>
  );
}
