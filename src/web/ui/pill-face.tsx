import { Check, type LucideIcon } from 'lucide-react';
import { cn } from '../lib/cn.ts';

/** Two to a row on a phone, `columns` across from a 32 rem container. */
export const pillGrid = (columns: 2 | 3 | 4) =>
  cn(
    'grid grid-cols-2 gap-2',
    columns === 4 && '@min-[32rem]:grid-cols-4',
    columns === 3 && '@min-[32rem]:grid-cols-3',
  );

/** The button of a pill: one line, 36 tall (44 on touch), accent ring when chosen. */
export const pillClass = (on: boolean, gated: boolean) =>
  cn(
    'relative flex min-h-9 items-center justify-center gap-1.5 border px-3 text-sm font-medium wl-colors pointer-coarse:min-h-11',
    on
      ? 'border-accent bg-accent-subtle text-fg-strong shadow-[inset_0_0_0_1px_var(--pk-accent)]'
      : 'border-border-strong bg-surface-raised text-fg',
    gated ? 'opacity-60' : 'hover:border-fg-muted',
  );

/** Icon and word; the chosen pill shows a check in place of its icon. */
export function PillFace({
  label,
  icon: Icon,
  checked,
}: {
  label: string;
  icon?: LucideIcon | undefined;
  checked: boolean;
}) {
  const Glyph = checked ? Check : Icon;
  return (
    <>
      {Glyph ? <Glyph aria-hidden className="size-4 shrink-0" /> : null}
      <span className="min-w-0 truncate">{label}</span>
    </>
  );
}
