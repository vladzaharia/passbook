import { Children, type ReactNode } from 'react';
import './info.css';

/** Info modules on screen at once; the host rotates the rest. */
export const INFO_STACK_MAX = 3;

/** A host's column of M3 to M8 tiles: at most three, full width of the pane, never squeezed to a sliver. */
export function InfoStack({ children, className }: { children: ReactNode; className?: string }) {
  const tiles = Children.toArray(children).slice(0, INFO_STACK_MAX);
  if (tiles.length === 0) return null;
  return <div className={['sm-stack', className ?? ''].filter(Boolean).join(' ')}>{tiles}</div>;
}
