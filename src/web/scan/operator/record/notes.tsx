import { Plus, StickyNote } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Button } from '../../../ui/button.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import { Kbd } from '../workspace/command-field.tsx';
import { NoteForm } from './note-form.tsx';
import { NoteItem } from './note-item.tsx';
import { type AddResult, useNotes } from './use-notes.ts';
import './notes.css';

const N = OPERATOR_COPY.notes;
const SHOWN = 3;

function AddNote({
  open,
  onOpen,
  onClose,
  onSave,
  from,
}: {
  /** The control that was focused when the form opened. */
  from: { current: HTMLElement | null };
  open: boolean;
  onOpen: () => void;
  onClose: (saved?: boolean) => void;
  onSave: (body: string) => Promise<AddResult>;
}) {
  const opener = useRef<HTMLButtonElement | null>(null);
  const was = useRef(false);
  const kept = useRef(false);
  useEffect(() => {
    // Closing hides the keyboard: a saved note takes focus, a cancel goes back to the Note button.
    if (was.current && !open) {
      const near = opener.current;
      const saved = kept.current
        ? near?.closest('.op-notes')?.querySelector<HTMLElement>('.op-staff-note')
        : null;
      const back = from.current?.isConnected ? from.current : near;
      (saved ?? back)?.focus();
    }
    was.current = open;
  }, [open, from]);
  if (open)
    return (
      <NoteForm
        onSave={onSave}
        onClose={(saved) => {
          kept.current = saved === true;
          onClose(saved);
        }}
      />
    );
  return (
    <button
      ref={opener}
      type="button"
      className="op-note-add"
      data-testid="op-note-add"
      aria-keyshortcuts="N"
      onClick={() => flushSync(onOpen)}
    >
      <Plus aria-hidden /> {N.add}
      <span className="op-keycap" aria-hidden>
        <Kbd>N</Kbd>
      </span>
    </button>
  );
}

/**
 * Staff notes on this person, newest first: one plain line each, with the author and the day.
 * Desk and above only; a Door never reaches this. `openSignal` is the N key and the Note button.
 */
export function Notes({
  api,
  passId,
  openSignal,
  manager,
  onAdded,
}: {
  api: ScanApi;
  passId: string;
  openSignal: number;
  /** A Manager and above may change any note; anyone else, their own. */
  manager: boolean;
  /** A note was saved: the history lists it too. */
  onAdded: () => void;
}) {
  const notes = useNotes(api, passId, true, onAdded);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const seen = useRef(openSignal);
  const from = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (openSignal !== seen.current) {
      const active = document.activeElement;
      from.current = active instanceof HTMLElement && active !== document.body ? active : null;
      setOpen(true);
    }
    seen.current = openSignal;
  }, [openSignal]);
  // Another person: no half-typed note carries over.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new pass closes the form
  useEffect(() => {
    setOpen(false);
    setAll(false);
  }, [passId]);
  return (
    <section className="op-block op-notes" aria-label={N.heading} data-testid="op-notes">
      <div className="op-block-h">
        <h3>
          <StickyNote aria-hidden /> {N.heading}
        </h3>
      </div>
      {notes.failed ? (
        <p className="op-hist-fail" role="status">
          {N.failed}{' '}
          <Button variant="link" onClick={notes.retry}>
            {N.retry}
          </Button>
        </p>
      ) : (
        <ul className="op-staff-notes">
          {(all ? notes.items : notes.items.slice(0, SHOWN)).map((note) => (
            <NoteItem
              key={note.id}
              note={note}
              mayChange={manager || note.own}
              onEdit={(body) => notes.edit(note.id, body)}
              onDelete={() => notes.remove(note.id)}
            />
          ))}
        </ul>
      )}
      {!all && notes.items.length > SHOWN ? (
        <Button variant="link" data-testid="op-notes-more" onClick={() => setAll(true)}>
          {OPERATOR_COPY.record.more.replace('{n}', String(notes.items.length - SHOWN))}
        </Button>
      ) : null}
      <AddNote
        key={passId}
        open={open}
        from={from}
        onOpen={() => {
          from.current = null;
          setOpen(true);
        }}
        onClose={() => setOpen(false)}
        onSave={notes.add}
      />
    </section>
  );
}
