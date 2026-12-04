import type { TourStep } from '../../../../shared/tours/types.ts';

/** How long a step waits for its target before it is skipped. */
export const TARGET_WAIT_MS = 1500;
/** Under this width the sidebar is a drawer, so steps use their narrow target. */
export const NARROW_MAX = 1023;

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
  radius: number;
}

/** The ids to try, the one for this width first. */
export function targetIds(step: TourStep, narrow: boolean): string[] {
  const ids = narrow ? [step.narrowTarget, step.target] : [step.target];
  return ids.filter((id): id is string => Boolean(id));
}

function shown(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none';
}

/** Every shown element of the first id that has any; several make one spotlight (a nav group). */
export function findTargets(ids: readonly string[], root: ParentNode = document): HTMLElement[] {
  for (const id of ids) {
    const els = Array.from(root.querySelectorAll<HTMLElement>(`[data-tour="${id}"]`)).filter(shown);
    if (els.length) return els;
  }
  return [];
}

/** Resolves with the targets once shown, or an empty list after `ms`. */
export function waitForTargets(
  ids: readonly string[],
  signal: AbortSignal,
  ms = TARGET_WAIT_MS,
): Promise<HTMLElement[]> {
  return new Promise((resolve) => {
    const now = findTargets(ids);
    if (now.length) return resolve(now);
    let frame = 0;
    const done = (els: HTMLElement[]) => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(els);
    };
    const abort = () => done([]);
    const timer = setTimeout(() => done(findTargets(ids)), ms);
    const poll = () => {
      const els = findTargets(ids);
      if (els.length) done(els);
      else frame = requestAnimationFrame(poll);
    };
    signal.addEventListener('abort', abort);
    frame = requestAnimationFrame(poll);
  });
}

/** One box around all the targets, with the first one's corner radius. */
export function unionBox(els: readonly Element[]): Box | null {
  if (!els.length) return null;
  let top = Number.POSITIVE_INFINITY;
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    top = Math.min(top, r.top);
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  const first = els[0] as Element;
  const radius = Number.parseFloat(getComputedStyle(first).borderTopLeftRadius) || 0;
  return { top, left, width: right - left, height: bottom - top, radius };
}

/** The open dialogs the tour did not open itself. */
export function foreignDialogOpen(root: ParentNode = document): boolean {
  return Array.from(
    root.querySelectorAll('[role="dialog"][data-state="open"], [role="alertdialog"]'),
  ).some((el) => !el.closest('[data-tour-own]'));
}
