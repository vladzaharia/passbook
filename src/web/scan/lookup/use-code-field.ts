import { type ChangeEvent, type RefObject, useLayoutEffect, useRef } from 'react';
import { caretAt, rowedCode, ungroup } from './typed-code.ts';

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
      lookup.change(rows ? el.value.replace(/\n/g, ' ') : el.value);
      return;
    }
    const at = el.selectionStart ?? el.value.length;
    let count = ungroup(el.value.slice(0, at)).length;
    let next = ungroup(el.value);
    const back = (e.nativeEvent as InputEvent).inputType === 'deleteContentBackward';
    if (back && next === ungroup(lookup.shown) && count > 0) {
      next = next.slice(0, count - 1) + next.slice(count);
      count -= 1;
    }
    caret.current = count;
    lookup.change(next);
  };
}
