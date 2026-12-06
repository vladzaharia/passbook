import { createElement, useCallback, useSyncExternalStore } from 'react';

/**
 * Where the lesson panel mounts. Radix traps focus, blocks outside clicks and aria-hides everything
 * outside an open modal's content, so a panel beside it would be cut off. Each kit dialog, alert
 * dialog and sheet renders a `<LessonHost />` inside its content; the panel portals into the newest
 * one, which Radix counts as inside. With none open the panel goes to the body.
 */
export interface LessonHostEntry {
  id: number;
  el: HTMLElement;
}

let stack: readonly LessonHostEntry[] = [];
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

/** Adds a host to the stack; the returned function removes it. */
export function registerHost(el: HTMLElement): () => void {
  const entry = { id: ++seq, el };
  stack = [...stack, entry];
  emit();
  return () => {
    stack = stack.filter((e) => e !== entry);
    emit();
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const top = (): LessonHostEntry | null => stack[stack.length - 1] ?? null;

/** The newest open host (a dialog, alert dialog or sheet), or null. */
export function useLessonHost(): LessonHostEntry | null {
  return useSyncExternalStore(subscribe, top, () => null);
}

/** An empty marker inside a modal's content; zero size, so it never changes the layout. */
export function LessonHost() {
  const ref = useCallback((el: HTMLDivElement | null) => (el ? registerHost(el) : undefined), []);
  return createElement('div', { ref, 'data-lesson-host': '', className: 'contents' });
}

let holding = false;

/**
 * True while a remounted panel is about to take back the focus it held (a dialog just closed). The
 * kit's close auto-focus (overlay.tsx) leaves focus alone then, so it lands on the panel and not on
 * the button that opened the dialog.
 */
export const lessonHoldsFocus = () => holding;
export const holdLessonFocus = (v: boolean) => {
  holding = v;
};
