import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tooltip } from '@/web/ui/index.ts';

/** An info icon beside a label; the tip shows on hover and focus. A kit follow-up replaces this copy. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children}>
      <button
        type="button"
        aria-label={label}
        // Inside a label a click must not toggle the control it names.
        onClick={(e) => e.preventDefault()}
        className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus [&_svg]:size-4"
      >
        <Info aria-hidden />
      </button>
    </Tooltip>
  );
}
