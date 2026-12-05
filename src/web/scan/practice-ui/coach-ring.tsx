import { cloneElement, type ReactElement, useEffect } from 'react';

/** Show me: the one control to tap gets a pulsing ring. It never takes the tap (pointer-events none). */
export function ShowMe({ on, children }: { on: boolean; children: ReactElement }) {
  return on ? cloneElement(children, { 'data-show-me': 'true' } as object) : children;
}

/** The scanner control a step points at, by its action. */
export const RING_TARGET: Record<string, string> = {
  start_scanning: '[data-testid="scan-start"]',
  undo: '.scan-strip-undo',
  look_up: '[data-testid="dock-lookup"]',
  done: '[data-testid="dock-primary"]',
  let_in: '[data-testid="dock-let-in"]',
};

/** Ring the control for `action`, drop the ring from the rest. Returns the cleanup. */
export function ringAction(action: string | null, root: ParentNode = document): () => void {
  const sel = action ? RING_TARGET[action] : null;
  const el = sel ? root.querySelector<HTMLElement>(sel) : null;
  el?.setAttribute('data-show-me', 'true');
  return () => el?.removeAttribute('data-show-me');
}

/** Rings the control of the next beat, and follows it as the screen changes (a verdict dock appears after a scan). */
export function useShowMe(action: string | null): void {
  useEffect(() => {
    if (!action) return;
    let clear = ringAction(action);
    const watch = new MutationObserver(() => {
      clear();
      clear = ringAction(action);
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      clear();
    };
  }, [action]);
}
