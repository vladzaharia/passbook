import { type FormEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { scanLine } from '../../../../shared/copy/scan.ts';
import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import { ApiError } from '../../../lib/errors.ts';
import { Button } from '../../../ui/button.tsx';
import { toast } from '../../../ui/toaster.tsx';
import type { ScanApi } from '../../api/scan-api.ts';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { scanId } from '../../platform/id.ts';
import type { ScanRuntime } from '../../platform/runtime.ts';
import { noteBody } from './look-model.ts';
import './look-note.css';

const N = LOOK_COPY.note;

/** A note the server turned away for good (a cap, a rule) is not queued; a lost connection is. */
const retryable = (error: unknown): boolean => !(error instanceof ApiError) || error.status >= 500;

/**
 * One line on the person, inline under the card. A chip fills the line, and Save is the second
 * tap. Online it goes up now; offline it is kept on the device and sent when the desk reconnects.
 */
export function QuickNote({
  passId,
  suggestions,
  online,
  api,
  runtime,
  onClose,
}: {
  passId: string;
  suggestions: readonly string[];
  online: boolean;
  api: Pick<ScanApi, 'addNote'>;
  runtime: Pick<ScanRuntime, 'notes'>;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const key = useRef(scanId());
  const hintId = useId();
  const field = useRef<HTMLInputElement | null>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  const body = noteBody(text, N.max);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!body || busy) return;
    setBusy(true);
    setProblem(false);
    const queue = async () => {
      await runtime.notes.add({ passId }, body);
      toast.info(N.queued);
    };
    try {
      if (online) {
        await api.addNote(passId, { body, idempotencyKey: key.current });
        toast.info(N.saved);
      } else await queue();
    } catch (error) {
      if (!retryable(error)) {
        setBusy(false);
        setProblem(true);
        return;
      }
      await queue();
    }
    onClose();
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onClose();
  };
  return (
    <form className="lk-note" onSubmit={save} onKeyDown={keys} data-testid="look-note">
      {suggestions.length ? (
        <ul className="lk-chips" aria-label={N.suggestions}>
          {suggestions.map((chip) => (
            <li key={chip}>
              <button
                type="button"
                className="lk-chip"
                onClick={() => {
                  setText(chip.slice(0, N.max));
                  field.current?.focus();
                }}
              >
                {chip}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <ScanTextField
        ref={field}
        value={text}
        maxLength={N.max}
        placeholder={N.placeholder}
        aria-label={N.label}
        autoComplete="off"
        enterKeyHint="done"
        onChange={(e) => setText(e.target.value)}
        onValueRestore={setText}
      />
      <div className="lk-note-foot">
        <span
          id={hintId}
          className="lk-note-hint"
          role={problem ? 'alert' : undefined}
          data-problem={problem || undefined}
        >
          {problem ? N.failed : body ? scanLine(N.left, { n: N.max - text.length }) : N.needText}
        </span>
        <Button type="button" variant="ghost" onClick={onClose}>
          {N.cancel}
        </Button>
        <Button type="submit" disabled={!body || busy} aria-describedby={hintId}>
          {N.save}
        </Button>
      </div>
    </form>
  );
}
