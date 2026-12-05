import { useEffect } from 'react';
import { ACCEPTED_COPY } from '../operator/accepted/accepted-copy.ts';

/** The scanner control a step points at, by its action. */
export const RING_TARGET: Record<string, string> = {
  start_scanning: '[data-testid="scan-start"]',
  undo: '.scan-strip-undo',
  look_up: '[data-testid="dock-lookup"]',
  done: '[data-testid="dock-primary"]',
  let_in: '[data-testid="dock-let-in"], [data-testid="op-let-in"]',
  check_in: '[data-testid="dock-primary"], [data-testid="scan-action-check-in"]',
  // The Desk (operator console).
  open_record: '[data-testid="op-result"]',
  open_whos_in: '.op-tab[data-view="inside"]',
  add_note: '[data-testid="op-note-add"]',
  open_reader: '[data-testid="hardware-pill"]',
  mark_seen: '[data-testid="op-seen"]',
  ask_manager: '[data-testid="dock-primary"]',
  manager_pin: '[data-testid="dock-primary"]',
  direction_out: '[data-testid="dock-direction"]',
  check_in_more: '[data-testid="dock-group"]',
  check_in_family: '[data-testid="dock-group"]',
  mark_out: '[data-testid="dock-tap-out"], [data-testid="op-mark-out"]',
  open_accepted: '[data-testid="op-accepted-stack"] .op-accepted-bar',
  show_form: `.op-accepted [role="radio"][aria-label="${ACCEPTED_COPY.formTitle.email}"]`,
  close_panel: '[data-testid="op-accepted-close"]',
};

/** Actions with nothing to ring: the camera does the work, or the step is a read. */
export const RINGLESS: readonly string[] = [
  'scan',
  'read',
  // Other rounds' controls: their targets arrive with those rounds.
  'pair',
  'find_me',
  'open_settings',
  'pause',
];

const WATCH = '.scan-shell';
const CONTROLS =
  '.scan-dock, .scan-dock-strip, [data-testid="scan-start"], .op-tabs, .op-list, .op-actions, .op-notes, .op-accepted, .op-accepted-stack';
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
