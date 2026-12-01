import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';
import './ticket.css';

export interface TicketStubRow {
  label: string;
  value: ReactNode;
}

export interface TicketStubProps {
  rows: TicketStubRow[];
  className?: string;
}

/** Money rows on the stub, such as "Price" and "Since". */
export function TicketStub({ rows, className }: TicketStubProps) {
  return (
    <dl className={cn('sl-rows', className)}>
      {rows.map((r) => (
        <div key={r.label} className="sl-row">
          <dt>{r.label}</dt>
          <dd>{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
