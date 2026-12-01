import { type ChangeEvent, type RefObject, useLayoutEffect, useRef } from 'react';
import { caretAt, editRaw, rowedCode } from './typed-code.ts';

interface Field {
  q: string;
  shown: string;
  change: (value: string) => void;
}

/**
 * The change handler for a field that shows a grouped code. Editing inside a grouped value keeps the caret
 * on the same character, and Backspace right after a gap deletes the character before it.
 */
type El = HTMLInputElement | HTMLTextAreaElement;

export function useCodeField(lookup: Field, field: RefObject<El | null>, rows = false) {
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (caret.current !== null && el && document.activeElement === el) {
      const at = caretAt(rows ? rowedCode(lookup.shown) : lookup.shown, caret.current);
      el.setSelectionRange(at, at);
    }
    caret.current = null;
  });
  return (e: ChangeEvent<El>) => {
    const el = e.target;
    if (lookup.shown === lookup.q) {
      lookup.change(el.value);
      return;
    }
    const at = el.selectionStart ?? el.value.length;
    const edit = editRaw(
      lookup.q,
      lookup.shown,
      el.value,
      at,
      (e.nativeEvent as InputEvent).inputType,
    );
    caret.current = edit.count;
    lookup.change(edit.raw);
  };
}
