import type { TargetId } from '../../../shared/tours/lesson-types.ts';
import { findTargets } from '../tour/engine/targets.ts';
import type { FieldState, OpenState } from './evaluate.ts';

const TOUR = '[data-tour]';

const tourId = (el: Element) => el.getAttribute('data-tour') ?? '';

/** Every `data-tour` form control (input, select, textarea) with its value and checked state. */
export function readFields(root: ParentNode = document): Record<TargetId, FieldState> {
  const out: Record<TargetId, FieldState> = {};
  for (const el of root.querySelectorAll<HTMLElement>(TOUR)) {
    const control =
      el instanceof HTMLInputElement ||
      el instanceof HTMLSelectElement ||
      el instanceof HTMLTextAreaElement
        ? el
        : el.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
            'input, select, textarea',
          );
    if (!control) continue;
    out[tourId(el)] = {
      value: control.value,
      checked: control instanceof HTMLInputElement ? control.checked : false,
    };
  }
  return out;
}

/** The wizard step shown inside `el`, 1-based, or null when it holds no wizard. */
export function wizardStepOf(el: Element): number | null {
  const mark = el.querySelector('[aria-current="step"]');
  if (!mark) return null;
  const item = mark.closest('li') ?? mark;
  // `mark` sits inside `el`, so its list item always has a parent.
  return Array.from((item.parentElement as Element).children).indexOf(item) + 1;
}

const targetsIn = (el: Element): string[] =>
  Array.from(el.querySelectorAll(TOUR), tourId).concat(el.matches(TOUR) ? [tourId(el)] : []);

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

/** The control's own words: its aria-label, else its text. */
export function labelOf(id: TargetId, root: ParentNode = document): string | null {
  const el = findTarget(id, root)[0];
  if (!el) return null;
  const label = el.getAttribute('aria-label') ?? el.textContent ?? '';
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
  const change = () => watch.onChange();
  root.addEventListener('click', click, true);
  root.addEventListener('input', change, true);
  root.addEventListener('change', change, true);
  const seen = new MutationObserver(change);
  seen.observe(root.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-state', 'aria-current'],
  });
  return () => {
    root.removeEventListener('click', click, true);
    root.removeEventListener('input', change, true);
    root.removeEventListener('change', change, true);
    seen.disconnect();
  };
}
