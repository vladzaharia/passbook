import { Sparkles } from 'lucide-react';
import { aiAbout, aiLeft, aiUsed } from '../../shared/copy/assistant-ui.ts';
import { cn } from '../lib/cn.ts';
import { formatShortDateIn } from '../lib/format.ts';

export interface CreditChipProps {
  /** Before a run: what it will cost about. */
  about?: number;
  /** After a run: what it cost. */
  used?: number;
  /** Credits left this period; null or absent when the plan has no allowance row. */
  left?: number | null;
  /** The plan's allowance: with `left` it sets the warning (20% or less). */
  limit?: number | null;
  /** The period's end, shown on hover in the org's zone. */
  resetsAt?: number;
  timeZone?: string;
  className?: string;
}

export type CreditTone = 'ok' | 'low' | 'out';

export function creditTone(left: number | null | undefined, limit: number | null | undefined) {
  if (left == null || limit == null || limit <= 0) return 'ok' satisfies CreditTone;
  if (left <= 0) return 'out' satisfies CreditTone;
  return left / limit <= 0.2 ? ('low' satisfies CreditTone) : ('ok' satisfies CreditTone);
}

/**
 * The assistant's credit pill: "About 15 credits · 300 left", "14 credits used · 286 left", or
 * "About 15 credits" alone. One inner text span, so the flex gap never splits the words.
 */
export function CreditChip({
  about,
  used,
  left,
  limit,
  resetsAt,
  timeZone,
  className,
}: CreditChipProps) {
  const tone = creditTone(left, limit);
  const lead = used !== undefined ? aiUsed(used) : about !== undefined ? aiAbout(about) : null;
  const tail = left == null ? null : aiLeft(left);
  const text = [lead, tail].filter(Boolean).join(' · ');
  const when = resetsAt && timeZone ? `Resets ${formatShortDateIn(resetsAt, timeZone)}` : undefined;
  return (
    <span
      data-tone={tone}
      title={when}
      className={cn(
        'as-credit inline-flex min-h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs font-medium whitespace-nowrap tabular-nums [&_svg]:size-3.5',
        tone === 'ok' && 'border-border bg-state-hover-tint text-fg-muted',
        tone === 'low' && 'border-warning-border bg-warning-subtle text-warning',
        tone === 'out' && 'border-danger-border bg-danger-subtle text-danger',
        className,
      )}
    >
      <Sparkles aria-hidden />
      <span>{text}</span>
    </span>
  );
}
