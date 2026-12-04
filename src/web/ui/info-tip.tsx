import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from './tooltip.tsx';

/**
 * A word the person may not know: an info button beside the label (never inside it, so the
 * control keeps its plain name), the meaning in a tooltip. `label` names the button.
 */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children} plainTitle>
      <button
        type="button"
        aria-label={label}
        data-info-tip=""
        className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full align-middle text-fg-muted hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:-m-3 pointer-coarse:size-11"
      >
        <Info aria-hidden className="size-3.5" />
      </button>
    </Tooltip>
  );
}
