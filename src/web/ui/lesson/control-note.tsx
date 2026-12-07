import { Compass } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';
import './rehearsal.css';

/**
 * A short note under a control that a lesson uses (or that only practice may touch). Pink rule on
 * the left, one line of words; it sits in the page's flow and never moves the control.
 */
export function ControlNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      data-rehearsal
      className={cn(
        'm-0 flex items-start gap-2 border-l-2 border-accent py-0.5 pl-2.5 text-xs text-fg-muted',
        className,
      )}
    >
      <Compass aria-hidden className="mt-px size-3.5 shrink-0 text-accent-fg" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
