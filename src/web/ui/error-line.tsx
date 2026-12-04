import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';

/** A field's error: alert icon and 12 px text in danger, announced when it appears. */
export function ErrorLine({ id, children }: { id?: string | undefined; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-xs text-danger">
      <CircleAlert aria-hidden className="mt-px size-3 shrink-0" />
      {children}
    </p>
  );
}
