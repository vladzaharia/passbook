import type { TargetId } from '../../../shared/tours/lesson-types.ts';
import { findTargets } from '../tour/engine/targets.ts';
import type { FieldState, OpenState } from './evaluate.ts';

const TOUR = '[data-tour]';

const tourId = (el: Element) => el.getAttribute('data-tour') ?? '';

/** The panel's own controls and stepper are never the page's. */
const HOST = '[data-lesson-host]';

/** What a Radix control wears instead of a native input (spec 1.4). */
const ARIA_STATE =
  '[aria-checked], [aria-selected], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="combobox"], [data-state="checked"], [data-state="on"], [data-state="active"]';
const ON_STATE = new Set(['checked', 'on', 'active']);

const isOn = (el: Element) => {
  const flag = el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected');
  return flag !== null ? flag === 'true' : ON_STATE.has(el.getAttribute('data-state') ?? '');
};

/** A Switch, Checkbox, RadioGroup item, Tab or Select trigger: its state from the attributes. */
function readAria(el: HTMLElement): FieldState | null {
  const found = Array.from(el.querySelectorAll<HTMLElement>(ARIA_STATE)).filter(
    (c) => !c.closest(HOST),
  );
  const all = el.matches(ARIA_STATE) ? [el, ...found] : found;
  // A group (radios, tabs) reads as its selected item.
  const pick = all.find(isOn) ?? all[0];
  if (!pick) return null;
  const on = isOn(pick);
  const text = (pick.textContent ?? '').trim();
  const empty = pick.hasAttribute('data-placeholder');
  const choice = pick.getAttribute('role') === 'combobox' ? !empty : on;
  return { value: pick.getAttribute('data-value') ?? (choice ? text : ''), checked: on };
}

/**
 * Every `data-tour` form control with its value and checked state. A native input, select or
 * textarea reads as itself; a kit control (Switch, Checkbox, Select, Tabs) reads from `aria-checked`,
 * `aria-selected` and `data-state`: `checked` is whether it is on, `value` is `data-value`, else the
 * text of what is selected (a Select shows its chosen option's label).
 */
export function readFields(root: ParentNode = document): Record<TargetId, FieldState> {
  const out: Record<TargetId, FieldState> = {};
  for (const el of root.querySelectorAll<HTMLElement>(TOUR)) {
    if (el.closest(HOST)) continue;
    const control =
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
        ? el
        : el.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
            'input, select, textarea',
          );
    if (control instanceof HTMLInputElement && control.type === 'radio') {
      // A group of native radios reads as the picked tile's label.
      const picked = el.querySelector<HTMLInputElement>('input[type="radio"]:checked');
      const label = (picked?.closest('label')?.textContent ?? '').trim();
      out[tourId(el)] = {
        value: picked ? label || picked.value : '',
        checked: !!picked,
        raw: picked?.value ?? '',
      };
      continue;
    }
    if (control) {
      out[tourId(el)] = {
        value: control.value,
        checked: control instanceof HTMLInputElement ? control.checked : false,
      };
      continue;
    }
    const aria = readAria(el);
    if (aria) out[tourId(el)] = aria;
  }
  return out;
}

/**
 * The wizard step shown inside `el`: 1-based, counting every step on the rail (skipped ones too),
 * or null when it holds no wizard. The lesson panel's own chapter stepper is not a wizard.
 */
export function wizardStepOf(el: Element): number | null {
  const mark = Array.from(el.querySelectorAll('[aria-current="step"]')).find(
    (m) => !m.closest(HOST),
  );
  if (!mark) return null;
  const item = mark.closest('li') ?? mark;
  // `mark` sits inside `el`, so its list item always has a parent.
  return Array.from((item.parentElement as Element).children).indexOf(item) + 1;
}

const targetsIn = (el: Element): string[] =>
  Array.from(el.querySelectorAll(TOUR))
    .filter((t) => !t.closest(HOST))
    .map(tourId)
    .concat(el.matches(TOUR) ? [tourId(el)] : []);

/** The dialogs, sheets and menus open now, with the lesson targets inside each. */
export function readOpen(root: ParentNode = document): OpenState[] {
  const out: OpenState[] = [];
  for (const el of root.querySelectorAll(
    '[role="dialog"][data-state="open"], [role="alertdialog"]',
  )) {
    out.push({
      kind: el.querySelector('[data-sheet-grip]') ? 'sheet' : 'dialog',
      targets: targetsIn(el),
      wizardStep: wizardStepOf(el),
    });
  }
  for (const el of root.querySelectorAll('[role="menu"]')) {
    out.push({ kind: 'menu', targets: targetsIn(el), wizardStep: null });
  }
  return out;
}

/** Shown elements for a target id (the v1 visibility test). */
export function findTarget(id: TargetId, root: ParentNode = document): HTMLElement[] {
  return findTargets([id], root);
}

/** Text of each text node, one space between, so a name and its sub-line stay apart. */
function textWords(el: Element): string {
  const words: string[] = [];
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const t = n.textContent?.trim();
    if (t) words.push(t);
  }
  return words.join(' ');
}

/** The control's own words: its aria-label, else its text. */
export function labelOf(id: TargetId, root: ParentNode = document): string | null {
  const el = findTarget(id, root)[0];
  if (!el) return null;
  const label = el.getAttribute('aria-label') ?? textWords(el);
  return label.trim() || null;
}

export interface DomWatch {
  /** A `data-tour` element was clicked, or an ancestor of the click carries one. */
  onClick(id: TargetId): void;
  /** Anything a check can read changed: an input, a change, or a `data-state` flip. */
  onChange(): void;
}

/** Capture listeners and a `data-state` observer; the one call undoes all of them. */
export function watchDom(watch: DomWatch, root: Document = document): () => void {
  const click = (e: Event) => {
    const hit = e.target instanceof Element ? e.target.closest(TOUR) : null;
    if (hit) watch.onClick(tourId(hit));
    watch.onChange();
  };
  // A select opens on pointer down and its list covers the trigger, so the click never lands on it.
  const press = (e: Event) => {
    if ((e as MouseEvent).button !== 0) return;
    const hit = e.target instanceof Element ? e.target.closest(`[role="combobox"]${TOUR}`) : null;
    if (hit && !hit.matches(':disabled, [aria-disabled="true"]')) click(e);
  };
  const change = () => watch.onChange();
  root.addEventListener('click', click, true);
  root.addEventListener('pointerdown', press, true);
  root.addEventListener('input', change, true);
  root.addEventListener('change', change, true);
  const seen = new MutationObserver(change);
  seen.observe(root.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-state', 'aria-current', 'aria-checked', 'aria-selected'],
  });
  return () => {
    root.removeEventListener('click', click, true);
    root.removeEventListener('pointerdown', press, true);
    root.removeEventListener('input', change, true);
    root.removeEventListener('change', change, true);
    seen.disconnect();
  };
}
