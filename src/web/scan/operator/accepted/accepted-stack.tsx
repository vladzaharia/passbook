import type { CSSProperties } from 'react';
import { ACCEPTED_COPY } from '../../accepted/copy.ts';

/**
 * The wallet stack: the cards peek out behind one bar. The bar opens the panel on the record's own
 * pass, or the first one. Fixed height, so the panes above reserve it.
 */
export function AcceptedStack({
  count,
  hasThis,
  open,
  onOpen,
}: {
  count: number;
  hasThis: boolean;
  open: boolean;
  onOpen: (el: HTMLButtonElement, byKeyboard: boolean) => void;
}) {
  const peeks = Math.min(Math.max(count - 1, 0), 3);
  return (
    <div className="op-accepted-stack" data-testid="op-accepted-stack" data-open={open}>
      {[1, 2, 3].slice(0, peeks).map((n) => (
        <span
          key={n}
          className="op-accepted-peek"
          aria-hidden="true"
          style={{ '--n': n } as CSSProperties}
        />
      ))}
      <button
        type="button"
        className="op-accepted-bar"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={(e) => onOpen(e.currentTarget, e.detail === 0)}
      >
        <span className="op-accepted-count">{ACCEPTED_COPY.count(count)}</span>
        {hasThis ? <span className="op-accepted-chip">{ACCEPTED_COPY.thisPass}</span> : null}
      </button>
    </div>
  );
}
