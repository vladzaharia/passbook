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
  check_in: '[data-testid="dock-primary"]',
  ask_manager: '[data-testid="dock-primary"]',
  manager_pin: '[data-testid="dock-primary"]',
  direction_out: '[data-testid="dock-direction"]',
  check_in_more: '[data-testid="dock-group"]',
  check_in_family: '[data-testid="dock-group"]',
  mark_out: '[data-testid="dock-tap-out"]',
};

/** Actions with nothing to ring: the camera does the work, or the step is a read. */
export const RINGLESS: readonly string[] = [
  'scan',
  'read',
  // Other rounds' controls: their targets arrive with those rounds.
  'open_record',
  'open_whos_in',
  'add_note',
  'open_accepted',
  'mark_seen',
  'pair',
  'find_me',
  'open_settings',
  'pause',
  'open_reader',
  'show_form',
  'close_panel',
];

const WATCH = '.scan-shell';
const CONTROLS = '.scan-dock, .scan-dock-strip, [data-testid="scan-start"]';
const touchesControls = (r: MutationRecord): boolean =>
  [r.target, ...r.addedNodes, ...r.removedNodes].some(
    (n) =>
      n instanceof Element && (n.closest(CONTROLS) !== null || n.querySelector(CONTROLS) !== null),
  );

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
    const watch = new MutationObserver((records) => {
      if (!records.some(touchesControls)) return;
      clear();
      clear = ringAction(action);
    });
    const root = document.querySelector(WATCH) ?? document.body;
    watch.observe(root, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      clear();
    };
  }, [action]);
}
