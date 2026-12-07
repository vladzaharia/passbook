import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { prefersReducedMotion } from '../../../lib/motion.ts';
import { CHECKING_HANDOFF_MS } from './checking-timing.ts';
import './checking-ticket.css';

type Box = { left: number; top: number; width: number; height: number };

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

export const STAFF_FROM = '.scan-checking-slot .chk-mark';
export const STAFF_TO = '[data-testid="scan-sheet"], .scan-result';

/**
 * The verdict takes over from the indicator at frame 0: the result is already on screen, and a ghost outline
 * grows from the ticket's rect to the result's rect while it fades. Reduced motion: no ghost, the result
 * simply replaces the indicator. Mount once next to the loop; `active` is true while the check runs.
 */
export function CheckingHandoff({
  active,
  from: fromSelector = STAFF_FROM,
  to: toSelector = STAFF_TO,
}: {
  active: boolean;
  /** The ticket's mark; defaults to the staff slot's. */
  from?: string;
  /** The result that takes over; defaults to the staff result. */
  to?: string;
}) {
  const last = useRef<Box | null>(null);
  const was = useRef(false);
  const ghost = useRef<HTMLSpanElement>(null);
  const [run, setRun] = useState<{ from: Box; to: Box } | null>(null);

  // Every commit: while checking, remember the ticket's rect; on the commit that ends it, measure the result.
  useLayoutEffect(() => {
    if (active) {
      const mark = document.querySelector(fromSelector);
      if (mark) last.current = boxOf(mark);
      was.current = true;
      return;
    }
    if (!was.current) return;
    was.current = false;
    const from = last.current;
    last.current = null;
    const target = document.querySelector(toSelector);
    if (!from || !target || prefersReducedMotion()) return;
    if (typeof Element.prototype.animate !== 'function') return;
    setRun({ from, to: boxOf(target) });
  });

  useLayoutEffect(() => {
    const el = ghost.current;
    if (!run || !el) return;
    const { from, to } = run;
    const a = el.animate(
      [
        { ...px(from), opacity: 1 },
        { ...px(to), opacity: 0 },
      ],
      { duration: CHECKING_HANDOFF_MS, easing: 'ease-out', fill: 'forwards' },
    );
    const done = () => setRun(null);
    a.addEventListener('finish', done);
    a.addEventListener('cancel', done);
    return () => a.cancel();
  }, [run]);

  return run
    ? createPortal(
        <span ref={ghost} className="chk-ghost" data-testid="checking-ghost" aria-hidden />,
        document.body,
      )
    : null;
}

const px = (b: Box) => ({
  left: `${b.left}px`,
  top: `${b.top}px`,
  width: `${b.width}px`,
  height: `${b.height}px`,
});
