import { useEffect } from 'react';

export type RingSurface = 'handheld' | 'operator';

/** A step's target per surface; a missing surface has nothing to ring. */
export type RingTarget = Partial<Record<RingSurface, string>>;

const t = (id: string) => `[data-testid="${id}"]`;
const both = (sel: string): RingTarget => ({ handheld: sel, operator: sel });
const operatorOnly = (sel: string): RingTarget => ({ operator: sel });

/** The scanner control a step points at, by its action and surface. */
export const RING_TARGET: Record<string, RingTarget> = {
  start_scanning: { handheld: t('scan-start') },
  undo: both('.scan-strip-undo'),
  look_up: { handheld: t('bar-type') },
  done: { handheld: `${t('dock-primary')}, ${t('dock-done')}` },
  let_in: { handheld: t('dock-let-in'), operator: t('op-let-in') },
  check_in: { handheld: t('dock-primary'), operator: t('scan-action-check-in') },
  ask_manager: both(t('scan-ask-manager')),
  manager_pin: {
    handheld: `${t('dock-primary')}, ${t('dock-pin')}`,
    operator: t('scan-manager-pin'),
  },
  direction_out: { handheld: t('dock-direction') },
  check_in_more: { handheld: t('dock-group') },
  check_in_family: { handheld: t('dock-group') },
  mark_out: { handheld: t('dock-tap-out'), operator: t('op-mark-out') },
  // The Desk (operator console) only.
  open_record: operatorOnly(t('op-result')),
  open_whos_in: operatorOnly('.op-tab[data-view="inside"]'),
  add_note: operatorOnly(t('op-note-add')),
  open_reader: operatorOnly(t('reader-chip')),
  mark_seen: operatorOnly(t('op-seen')),
  open_accepted: operatorOnly(`${t('op-accepted-stack')} .op-accepted-bar`),
  show_form: operatorOnly(`.op-accepted ${t('accepted-tab-email')}`),
  close_panel: operatorOnly(t('op-accepted-close')),
};

/** Ids that arrive with a Scanners PR still open: allowed as unrendered until it merges. */
export const PENDING_RING_IDS: readonly string[] = [
  'dock-done', // Scanners PR #1384 (wp/dock-ids @ 8b456dedd5)
  'dock-pin', // Scanners PR #1384
];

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
  '.scan-input-bar, .scan-sheet-actions, .scan-dock-strip, [data-testid="scan-start"], .op-tabs, .op-list, .op-actions, .op-notes, .op-accepted, .op-accepted-stack';
const touchesControls = (r: MutationRecord): boolean =>
  [r.target, ...r.addedNodes, ...r.removedNodes].some(
    (n) =>
      n instanceof Element && (n.closest(CONTROLS) !== null || n.querySelector(CONTROLS) !== null),
  );

/** Ring the control for `action`, drop the ring from the rest. Returns the cleanup. */
export function ringAction(
  action: string | null,
  root: ParentNode = document,
  surface?: RingSurface,
): () => void {
  const target = action ? RING_TARGET[action] : undefined;
  // Without a surface, the handheld target wins and the Operator's is the fallback.
  const sel = surface ? target?.[surface] : (target?.handheld ?? target?.operator);
  const el = sel ? root.querySelector<HTMLElement>(sel) : null;
  el?.setAttribute('data-show-me', 'true');
  return () => el?.removeAttribute('data-show-me');
}

/** Rings the control of the next beat, and follows it as the screen changes (a verdict dock appears after a scan). */
export function useShowMe(action: string | null, surface?: RingSurface): void {
  useEffect(() => {
    if (!action) return;
    let clear = ringAction(action, document, surface);
    const watch = new MutationObserver((records) => {
      if (!records.some(touchesControls)) return;
      clear();
      clear = ringAction(action, document, surface);
    });
    const root = document.querySelector(WATCH) ?? document.body;
    watch.observe(root, { childList: true, subtree: true });
    return () => {
      watch.disconnect();
      clear();
    };
  }, [action, surface]);
}
