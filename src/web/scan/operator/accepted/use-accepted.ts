import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormKind } from '../../../pass-forms/index.ts';
import { useDeskSignal } from '../../practice-ui/desk-signal.tsx';
import { focusSearch } from '../workspace/focus.ts';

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

/** The Desk shell's state: open or not, where focus goes, and the practice signals. */
export function useAccepted({ keys }: { keys: boolean }) {
  const signal = useDeskSignal();
  const [open, setOpen] = useState(false);
  const [focusIn, setFocusIn] = useState(false);
  const opener = useRef<HTMLElement | null>(null);

  const show = useCallback(
    (from?: HTMLElement | null, byKeyboard = false) => {
      if (from) opener.current = from;
      setFocusIn(byKeyboard);
      setOpen(true);
      signal.emit('panel_open', 'open_accepted');
    },
    [signal],
  );
  const close = useCallback(() => {
    setOpen(false);
    signal.emit('panel_closed', 'close_panel');
    if (keys) focusSearch(false);
    else opener.current?.focus();
  }, [keys, signal]);
  const form = useCallback(
    (k: FormKind) => {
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

  return { open, focusIn, show, close, form };
}
