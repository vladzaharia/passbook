import { useState } from 'react';
import { NOTE_MAX } from '../../../shared/contracts/scan-history.ts';
import { scanLine } from '../../../shared/copy/scan-line.ts';
import { ScanTextField } from '../input/wedge-field.tsx';
import { ActionButton } from '../ui/action-button.tsx';
import { SheetFrame } from '../ui/sheet-frame.tsx';
import { LOOK_COPY } from './look-copy.ts';
import './quick-note.css';

/**
 * Add note: one line, the org's chips for one tap, 280 characters. Save keeps the sheet open until
 * the note is kept (or queued), so a refusal leaves the text to fix.
 */
export function QuickNote({
  who,
  suggestions,
  onSave,
  onClose,
}: {
  who: string;
  suggestions: readonly string[];
  onSave: (body: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const body = text.trim();
  const save = async () => {
    if (!body || busy) return;
    setBusy(true);
    const ok = await onSave(body);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <SheetFrame
      label={LOOK_COPY.noteTitle}
      onClose={onClose}
      tray
      fit
      header={
        <div className="scan-note-who">
          <b dir="auto">{who}</b>
        </div>
      }
      footer={
        <>
          <ActionButton data-testid="scan-note-cancel" onClick={onClose}>
            {LOOK_COPY.noteCancel}
          </ActionButton>
          <ActionButton
            primary
            variant="filled"
            data-testid="scan-note-save"
            disabled={!body || busy}
            onClick={() => void save()}
          >
            {LOOK_COPY.noteSave}
          </ActionButton>
        </>
      }
    >
      <form
        className="scan-note-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {suggestions.length > 0 ? (
          <ul className="scan-note-chips">
            {suggestions.map((chip) => (
              <li key={chip}>
                <button
                  type="button"
                  className="scan-note-chip"
                  onClick={() =>
                    setText((was) => (was ? `${was} ${chip}` : chip).slice(0, NOTE_MAX))
                  }
                >
                  {chip}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <ScanTextField
          aria-label={LOOK_COPY.noteLabel}
          placeholder={LOOK_COPY.notePlaceholder}
          maxLength={NOTE_MAX}
          value={text}
          autoFocus
          onChange={(e) => setText(e.target.value)}
          onValueRestore={setText}
        />
        <small className="scan-note-count" data-near={text.length > NOTE_MAX - 20 || undefined}>
          {scanLine(LOOK_COPY.noteCount, { n: text.length, max: NOTE_MAX })}
        </small>
      </form>
    </SheetFrame>
  );
}
