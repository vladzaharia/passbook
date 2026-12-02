import type { ReactNode } from 'react';

/** A visible name above a segmented control (the control carries its own accessible name). */
export function Titled({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span aria-hidden="true" className="text-sm font-medium text-fg-strong">
        {title}
      </span>
      {children}
    </div>
  );
}
