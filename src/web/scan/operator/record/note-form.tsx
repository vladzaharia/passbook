import { type FormEvent, type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { NOTE_MAX, NoteSchema } from '../../../../shared/contracts/scan-history.ts';
import { scanLine } from '../../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { Button } from '../../../ui/button.tsx';
import { ScanTextField } from '../../input/wedge-field.tsx';
import { useDeskBusy } from '../../practice-ui/desk-signal.tsx';
import type { AddResult } from './use-notes.ts';

const N = OPERATOR_COPY.notes;
/** The counter shows only when the line is nearly full. */
const COUNT_FROM = NOTE_MAX - 40;
const FAIL: Record<Exclude<AddResult, 'ok'>, string> = {
  full: N.full,
  device: N.deviceFull,
  wait: N.wait,
  failed: N.saveFailed,
};

/**
 * One plain line, saved or dropped. The draft lives here and nowhere else: closing the form, or
 * another person opening, ends it, so a half-typed note never reaches the next person.
 */
export function NoteForm({
  initial = '',
  onSave,
  onClose,
}: {
  initial?: string;
  onSave: (body: string) => Promise<AddResult>;
  /** `saved` is true when the note was kept. */
  onClose: (saved?: boolean) => void;
}) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useDeskBusy('note', text.trim() !== '');
  const field = useRef<HTMLInputElement | null>(null);
  const form = useRef<HTMLFormElement | null>(null);
  // In the tap itself, so the keyboard comes up: bring the form to the top, then focus unscrolled.
  useLayoutEffect(() => {
    const pane = form.current?.closest('.op-record-pane');
    pane?.setAttribute('data-editing', '');
    form.current?.scrollIntoView?.({ block: 'start' });
    field.current?.focus({ preventScroll: true });
    return () => pane?.removeAttribute('data-editing');
  }, []);
  const parsed = NoteSchema.safeParse(text);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!parsed.success || busy) return;
    setBusy(true);
    const result = await onSave(parsed.data);
    setBusy(false);
    if (result === 'ok') onClose(true);
    else setProblem(FAIL[result]);
  };
  const keys = (e: KeyboardEvent) => {
    // A key still composing (IME) is the keyboard's, not a save.
    if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
      e.preventDefault();
      return;
    }
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    onClose();
  };
  return (
    <form
      ref={form}
      className="op-note-form"
      onSubmit={submit}
      onKeyDown={keys}
      data-testid="op-note-form"
    >
      <ScanTextField
        ref={field}
        value={text}
        maxLength={NOTE_MAX}
        placeholder={N.placeholder}
        aria-label={N.label}
        autoComplete="off"
        enterKeyHint="done"
        autoCapitalize="sentences"
        onChange={(e) => setText(e.target.value)}
        onValueRestore={setText}
      />
      <div className="op-note-foot">
        <span
          className="op-note-hint"
          role={problem ? 'alert' : undefined}
          data-problem={problem ? true : undefined}
        >
          {problem ??
            (text.length >= COUNT_FROM ? scanLine(N.left, { n: NOTE_MAX - text.length }) : '')}
        </span>
        <Button type="button" variant="ghost" onClick={() => onClose()}>
          {N.cancel}
        </Button>
        <Button type="submit" aria-disabled={!parsed.success || busy || undefined}>
          {busy ? N.saving : N.save}
        </Button>
      </div>
    </form>
  );
}
