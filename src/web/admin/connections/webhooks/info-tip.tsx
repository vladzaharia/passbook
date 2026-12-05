import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '../../../ui/index.ts';

/** A meaning that does not need a line of its own: an info button beside the label, the text on hover and focus. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-9"
      >
        <Info aria-hidden className="size-4" />
      </button>
    </Tooltip>
  );
}
