import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormKind } from '../../../pass-forms/index.ts';
import { useDeskSignal } from '../../practice-ui/desk-signal.tsx';
import { focusSearch } from '../workspace/focus.ts';
import {
  type AcceptedPass,
  type CurrentTemplate,
  keepForm,
  matchCurrent,
  orderStack,
  stepIndex,
} from './accepted-model.ts';

/**
 * A text field has the Esc first (the Desk's order: a note closes, a search with text clears). Only the
 * empty search field lets it through, so the panel closes without a press to leave the field.
 */
const fieldOwnsEsc = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.value.length > 0) return true;
  return !el.matches('[data-operator-search]');
};

const otherDialog = (): boolean =>
  document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"]') !== null;

/** The stack's state: the passes in order ("This pass" first), which is open and in which form. */
export function useAccepted({
  passes,
  current,
  keys,
}: {
  passes: readonly AcceptedPass[];
  current: CurrentTemplate | null;
  keys: boolean;
}) {
  const signal = useDeskSignal();
  const thisId = matchCurrent(passes, current);
  const ordered = useMemo(() => orderStack(passes, thisId), [passes, thisId]);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [kind, setKind] = useState<FormKind>('wallet');
  const [focusIn, setFocusIn] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const pass = ordered[Math.min(index, Math.max(ordered.length - 1, 0))];

  const show = useCallback(
    (at: number, from?: HTMLElement | null, byKeyboard = false) => {
      if (from) opener.current = from;
      setFocusIn(byKeyboard);
      setIndex(at);
      const next = keepForm(ordered[at], kind);
      setKind(next);
      setOpen(true);
      signal.emit('panel_open', 'open_accepted');
      if (next === 'email') signal.emit('form_shown', 'show_form');
    },
    [ordered, signal, kind],
  );
  const close = useCallback(() => {
    setOpen(false);
    signal.emit('panel_closed', 'close_panel');
    if (keys) focusSearch(false);
    else opener.current?.focus();
  }, [keys, signal]);
  const step = useCallback(
    (by: 1 | -1) => {
      const at = stepIndex(index, ordered.length, by);
      setIndex(at);
      setKind((k) => keepForm(ordered[at], k));
    },
    [index, ordered],
  );
  const choose = useCallback(
    (k: FormKind) => {
      setKind(k);
      if (k === 'email') signal.emit('form_shown', 'show_form');
    },
    [signal],
  );

  // Esc closes the panel before the Desk's own Esc (close the record) sees it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return;
      if (fieldOwnsEsc(e.target) || otherDialog()) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, close]);

  return { ordered, thisId, pass, open, focusIn, kind, show, close, step, choose };
}
