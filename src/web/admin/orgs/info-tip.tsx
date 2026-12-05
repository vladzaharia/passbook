import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '@/web/ui/index.ts';

/** A meaning that does not fit a label: an info icon with the words in a tooltip. Kit has none yet. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-fg-muted wl-colors hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:size-11"
      >
        <Info aria-hidden className="size-4" />
      </button>
    </Tooltip>
  );
}
