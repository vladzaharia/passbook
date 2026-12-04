import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '../../ui/index.ts';

/** A small "i" beside a label: the tip shows on hover and focus. A kit follow-up replaces this copy. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className="ml-1 inline-flex size-4 cursor-pointer items-center justify-center align-middle text-fg-muted hover:text-fg"
      >
        <Info aria-hidden="true" className="size-3.5" />
      </button>
    </Tooltip>
  );
}
