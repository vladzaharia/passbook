import { ArrowRight } from 'lucide-react';
import { cn } from '@/web/lib/cn.ts';

/** The old value struck through, then the new one; stacked in a narrow list. */
export function ValueChange({ from, to, dim }: { from: string; to: string; dim?: boolean }) {
  return (
    <span className="flex flex-col items-end whitespace-nowrap text-sm tabular-nums @md:flex-row @md:items-center @md:gap-1.5">
      <s className="text-fg-muted">{from}</s>
      <ArrowRight aria-hidden className="hidden size-3.5 shrink-0 text-fg-muted @md:block" />
      <span className={cn('font-semibold', dim ? 'text-fg-muted' : 'text-fg-strong')}>{to}</span>
    </span>
  );
}
