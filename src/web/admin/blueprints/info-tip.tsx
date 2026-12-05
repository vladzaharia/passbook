import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '../../ui/tooltip.tsx';

/** A word or choice the person may not know: an info button beside the label, the meaning in a tooltip. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:size-11"
      >
        <Info aria-hidden className="size-3.5" />
      </button>
    </Tooltip>
  );
}
