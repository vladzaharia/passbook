import { type CSSProperties, type ReactNode, useId } from 'react';
import type { SleeveStampKey } from '@/shared/copy/plan-sleeve.ts';
import { cn } from '../../lib/cn.ts';
import { PlanIcon } from '../../ui/plan-icon.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import '@/generated/plan-icons.css';
import { Stamp } from './stamp.tsx';
import './ticket.css';

export interface TicketPrice {
  amount: string;
  /** "a month". */
  per?: string;
}

export interface TicketProps {
  /** `addon` and `event` are reserved. */
  variant?: 'plan' | 'addon' | 'event';
  /** Preset id: the icon and the accent (--plan-accent-<id>). */
  plan: string;
  title: string;
  price?: TicketPrice;
  /** Below the price: a TicketStub. */
  stub?: ReactNode;
  stamp?: SleeveStampKey;
  /** Meters. */
  children?: ReactNode;
  loading?: boolean;
  className?: string;
}

const ROWS = [0, 1, 2];

/** The plan, big. Not interactive: nothing on it is a button. */
export function Ticket({
  variant = 'plan',
  plan,
  title,
  price,
  stub,
  stamp,
  children,
  loading,
  className,
}: TicketProps) {
  const titleId = useId();
  const accent = { '--sl-a': `var(--plan-accent-${plan}, var(--pk-accent))` } as CSSProperties;
  return (
    <article
      className={cn('sl-ticket', loading && 'is-loading', className)}
      data-variant={variant}
      data-plan={plan}
      style={accent}
      aria-labelledby={loading ? undefined : titleId}
      aria-busy={loading || undefined}
    >
      <div className="sl-face">
        <div className="sl-body">
          <div className="sl-top">
            {loading ? (
              <Skeleton className="sl-icon" />
            ) : (
              <PlanIcon id={plan} className="sl-icon" />
            )}
            {loading ? (
              <Skeleton className="sl-name-skel" />
            ) : (
              <h3 className="sl-name" id={titleId}>
                {title}
              </h3>
            )}
          </div>
          <div className="sl-meters">
            {loading ? ROWS.map((i) => <Skeleton key={i} className="sl-row-skel" />) : children}
          </div>
        </div>
        <div className="sl-stubcol">
          {loading || stamp ? (
            <div className="sl-stamp-slot">
              {loading || !stamp ? null : <Stamp state={stamp} />}
            </div>
          ) : null}
          {loading ? (
            <Skeleton className="sl-price-skel" />
          ) : price ? (
            <p className="sl-price">
              <b>{price.amount}</b>
              {price.per ? <span>{price.per}</span> : null}
            </p>
          ) : null}
          {loading ? stub ? <Skeleton className="sl-stub-skel" /> : null : stub}
        </div>
      </div>
    </article>
  );
}
