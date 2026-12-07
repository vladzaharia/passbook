import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Draws the on-screen keys into the panel's foot, above the primary action, outside the scroller. */
export function KeysPortal({ slot, children }: { slot: HTMLElement | null; children: ReactNode }) {
  return slot ? createPortal(children, slot) : null;
}

/** Keeps the field being typed into above the keys. */
export function showField(el: HTMLElement) {
  const target = el.closest<HTMLElement>('[data-field]') ?? el;
  // Twice: the keys may swap layout (and height) a frame after the focus lands.
  requestAnimationFrame(() => {
    target.scrollIntoView?.({ block: 'center' });
    requestAnimationFrame(() => target.scrollIntoView?.({ block: 'nearest' }));
  });
}
