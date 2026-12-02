/**
 * The focus manager's DOM side. Zones, the field and the record heading are found by attribute,
 * so the keys hook and the components agree without sharing refs. Nothing here moves focus on
 * its own: callers do, and only for something the operator did.
 */
import type { Zone } from '../keys.ts';

export const SEARCH_SELECTOR = '[data-operator-search]';
const HEADING_SELECTOR = '[data-operator-heading]';
const NON_TEXT = new Set([
  'button',
  'checkbox',
  'radio',
  'submit',
  'reset',
  'range',
  'color',
  'file',
  'image',
]);
const INTERACTIVE =
  'button, a[href], summary, select, [role="tab"], [role="option"], [role="menuitem"], [role="button"], [role="switch"], [role="checkbox"]';

const isTextControl = (el: Element): boolean =>
  (el instanceof HTMLInputElement && !NON_TEXT.has(el.type)) ||
  el instanceof HTMLTextAreaElement ||
  el instanceof HTMLSelectElement ||
  (el instanceof HTMLElement && el.isContentEditable);

export function zoneOf(el: Element | null): Zone {
  if (!el) return 'record';
  if (el.matches(SEARCH_SELECTOR)) return 'search';
  return isTextControl(el) ? 'text' : 'record';
}

/** The target takes Enter and Space itself. */
export const isInteractive = (el: Element | null): boolean => Boolean(el?.closest(INTERACTIVE));

/** A dialog, or a menu or listbox that has the keys (menu typeahead): the workspace's keys stand aside. */
export const dialogOpen = (): boolean =>
  document.querySelector(
    '[role="dialog"][data-state="open"], [role="alertdialog"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]',
  ) !== null;

export const searchField = (): HTMLInputElement | null =>
  document.querySelector<HTMLInputElement>(SEARCH_SELECTOR);

/** Into the field with its text selected, so the next key replaces it. */
export function focusSearch(select = true): void {
  const field = searchField();
  if (!field) return;
  field.focus();
  if (select) field.select();
}

/** The record's heading, else the record pane. Not a tab stop until focus lands on it. */
export function focusHeading(): boolean {
  const pane = document.querySelector<HTMLElement>('[data-operator-record]');
  const heading = pane?.querySelector<HTMLElement>(`${HEADING_SELECTOR}, h2, h1`) ?? pane ?? null;
  if (!heading) return false;
  if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
  heading.focus({ preventScroll: true });
  // Under one column the idle view is not shown, and a hidden element takes no focus.
  return document.activeElement === heading;
}

const headingEl = (): HTMLElement | null => {
  const pane = document.querySelector<HTMLElement>('[data-operator-record]');
  return pane?.querySelector<HTMLElement>(`${HEADING_SELECTOR}, h2, h1`) ?? pane ?? null;
};

/** The roll-call strip's Next button: S and X leave focus here, so S then Enter walks the list. */
export const rollNext = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('[data-rc-next]');

function tryFocus(el: HTMLElement | null): boolean {
  if (!el?.isConnected) return false;
  if (el instanceof HTMLInputElement) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el && el.value) el.select();
    return document.activeElement === el;
  }
  if (!el.hasAttribute('tabindex') && !el.matches('button, a[href], input, select, textarea'))
    el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/**
 * The one place that moves focus after something the operator did. The chain is the target, the
 * record heading, then the field (its text selected); it never leaves focus on `<body>`.
 */
export function settleFocus(target?: HTMLElement | null): boolean {
  return tryFocus(target ?? null) || tryFocus(headingEl()) || tryFocus(searchField());
}

/**
 * Like `settleFocus`, but the target may not have mounted yet: look again for `frames` frames.
 * `needed` is asked each frame, so focus the operator placed meanwhile is not taken back.
 */
export function settleFocusSoon(
  find: () => HTMLElement | null,
  frames = 2,
  needed: () => boolean = () => true,
): void {
  const step = (left: number) =>
    requestAnimationFrame(() => {
      if (!needed()) return;
      const el = find();
      if (el?.isConnected || left <= 1) settleFocus(el);
      else step(left - 1);
    });
  step(frames);
}

/** Nothing has focus: the control that held it is gone. */
export const focusLost = (): boolean =>
  !document.activeElement || document.activeElement === document.body;

/** The list panel, as a focus target that is not a tab stop. Touch goes here, never to the field. */
export function focusPanel(): void {
  const panel = document.querySelector<HTMLElement>('.op-panel');
  if (!panel) return;
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  panel.focus({ preventScroll: true });
}

/**
 * Where focus returns after a record closes: its opener, else the heading, else the field. On touch
 * the field would raise the on-screen keyboard, so it is the opener's row, else the list panel.
 */
export function focusAfterClose(opener: string | null, touch = false): void {
  const row =
    opener && opener !== 'search'
      ? document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(opener)}"] [data-roving]`)
      : null;
  if (row) row.focus();
  else if (touch) focusPanel();
  else if (opener === 'search') settleFocus(searchField());
  else settleFocus();
}

const firstRow = (): HTMLElement | null =>
  document.querySelector<HTMLElement>('.op-panel [data-roving]');

/**
 * Compact Back: the list is in front again, so focus goes to the row that opened the record, else
 * the first row, else the field (the panel on touch, where the field would raise the keyboard).
 * A record opened from the field returns to the field. Never `<body>`.
 */
export function focusAfterBack(opener: string | null, touch = false): void {
  const row =
    opener && opener !== 'search'
      ? document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(opener)}"] [data-roving]`)
      : null;
  if (row) row.focus();
  else if (opener === 'search' && !touch) settleFocus(searchField());
  else if (!tryFocus(firstRow())) {
    if (touch) focusPanel();
    else settleFocus(searchField());
  }
}

/** Esc from an empty field with the list in front: the heading is covered, so the list takes focus. */
export function leaveField(): void {
  if (!tryFocus(firstRow())) focusPanel();
}

/**
 * Focus sits in a pane that is now covered (inert), or was lost with it: it goes to the record
 * heading when the record is in front, else the field (on touch the first row, so no keyboard
 * rises). Focus that is fine is left alone.
 */
export function focusOutOfCovered(front: 'list' | 'record', touch = false): void {
  if (!focusLost() && !document.activeElement?.closest('[inert]')) return;
  if (front === 'record' && focusHeading()) return;
  if (touch) leaveField();
  else settleFocus(searchField());
}

/** The key of the list row that holds focus, if one does. */
export const rowKeyOfFocus = (): string | null =>
  document.activeElement?.closest('[data-row-key]')?.getAttribute('data-row-key') ?? null;

/** The keycap for a command flashes for 160 ms when its key fires. */
const flashTimers = new WeakMap<HTMLElement, number>();
export function flashKey(id: string) {
  const el = document.querySelector<HTMLElement>(`[data-command="${id}"]`);
  if (!el) return;
  window.clearTimeout(flashTimers.get(el));
  el.setAttribute('data-fired', '');
  flashTimers.set(
    el,
    window.setTimeout(() => el.removeAttribute('data-fired'), 160),
  );
}

/** A fresh console in keys mode rests on the idle heading, else the field: never on <body>. */
export function restOnLoad(touch: boolean): void {
  if (!touch && focusLost()) settleFocusSoon(() => null, 2, focusLost);
}
