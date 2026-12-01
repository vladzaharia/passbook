import { ArrowRight } from 'lucide-react';
import { cn } from '@/web/lib/cn.ts';

/** The old value struck through, then the new one. */
export function ValueChange({ from, to, dim }: { from: string; to: string; dim?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-sm tabular-nums">
      <s className="text-fg-muted">{from}</s>
      <ArrowRight aria-hidden className="size-3.5 shrink-0 text-fg-muted" />
      <span className={cn('font-semibold', dim ? 'text-fg-muted' : 'text-fg-strong')}>{to}</span>
    </span>
  );
}
