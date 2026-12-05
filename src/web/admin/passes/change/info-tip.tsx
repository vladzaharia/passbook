import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '../../../ui/index.ts';

/** An info icon beside a label: the meaning in a tooltip. A kit follow-up replaces this local copy. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        className="ml-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-full align-middle text-fg-muted hover:text-fg-strong"
      >
        <Info aria-hidden className="size-3.5" />
      </button>
    </Tooltip>
  );
}
