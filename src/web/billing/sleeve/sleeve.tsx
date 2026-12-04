import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';
import './sleeve.css';

export interface SleeveProps {
  /** Id of the heading that names this section. */
  labelledBy: string;
  ticket: ReactNode;
  /** Add-on pockets, beside the ticket from 52rem. Empty is one column. */
  pockets?: ReactNode;
  /** The ticket fills its column instead of keeping a card's width. */
  fill?: boolean;
  className?: string;
}

/** The plan ticket and, later, its pockets. It sizes its children by its own width. */
export function Sleeve({ labelledBy, ticket, pockets, fill, className }: SleeveProps) {
  return (
    <section
      aria-labelledby={labelledBy}
      className={cn('sl-sleeve', pockets && 'has-pockets', fill && 'is-fill', className)}
    >
      <div className="sl-main">{ticket}</div>
      {pockets ? <div className="sl-pockets">{pockets}</div> : null}
    </section>
  );
}
