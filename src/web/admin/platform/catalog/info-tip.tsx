import { Info } from 'lucide-react';
import { Tooltip } from '@/web/ui/index.ts';

/** A small "i" beside a label: the tip shows on hover and focus. */
export function InfoTip({ text }: { text: string }) {
  return (
    <Tooltip content={text}>
      <button
        type="button"
        aria-label={text}
        className="ml-1 inline-flex size-4 cursor-pointer items-center justify-center align-middle text-fg-muted hover:text-fg"
      >
        <Info aria-hidden="true" className="size-3.5" />
      </button>
    </Tooltip>
  );
}
