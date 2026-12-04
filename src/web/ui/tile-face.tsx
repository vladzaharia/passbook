import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn.ts';
import { Tick } from './checkbox.tsx';

/** The selection mark: a dot for one-of (radio), a tick for any-of (check). */
export function ChoiceMark({
  checked,
  kind,
  className,
}: {
  checked: boolean;
  kind: 'radio' | 'check';
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center border',
        kind === 'check' ? 'rounded-sm' : 'rounded-full',
        checked
          ? 'border-accent bg-accent text-accent-on'
          : 'border-border-strong bg-surface-raised text-transparent',
        className,
      )}
    >
      {checked ? (
        kind === 'check' ? (
          <Tick draw className="size-3.5 wl-choice-pop" />
        ) : (
          <span className="size-2 rounded-full bg-accent-on wl-choice-pop" />
        )
      ) : null}
    </span>
  );
}

/**
 * The look of a tile: icon (or media), label, one-line description, mark and accent ring. The
 * button or label that wraps it owns focus and behaviour; OptionTile and ChoiceGroup's tiles draw
 * through this so a tile is the same wherever it appears.
 */
export function TileFace({
  label,
  description,
  icon: Icon,
  media,
  checked,
  kind = 'radio',
  gated,
  invalid,
  extra,
  mark = true,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon | undefined;
  /** A visual in place of the icon (template still, avatar). */
  media?: ReactNode;
  checked: boolean;
  kind?: 'radio' | 'check';
  gated?: boolean | undefined;
  invalid?: boolean | undefined;
  /** Under the text: a tag or a gate reason. */
  extra?: ReactNode;
  /** False for a tile that acts as a button: no radio or check. */
  mark?: boolean;
  /** Merged last, so a consumer's layout wins. */
  className?: string | undefined;
}) {
  return (
    <span
      className={cn(
        'relative flex min-h-16 items-start gap-3 rounded-lg border p-4 pointer-coarse:min-h-11 wl-colors',
        mark && 'pr-10',
        checked
          ? 'border-accent bg-accent-subtle shadow-[inset_0_0_0_1px_var(--pk-accent)]'
          : invalid
            ? 'border-danger bg-surface-raised'
            : 'border-border-strong bg-surface-raised',
        !gated && !checked && 'group-hover:border-fg-muted',
        className,
      )}
    >
      <span className={cn('flex min-w-0 flex-1 items-start gap-3', gated && 'opacity-60')}>
        {media ??
          (Icon ? (
            <span
              aria-hidden
              className={cn(
                'inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface-sunken',
                checked ? 'border-accent/45 text-accent-fg' : 'text-fg-muted',
              )}
            >
              <Icon className="size-5" />
            </span>
          ) : null)}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-fg-strong">{label}</span>
          {description ? (
            <span className="line-clamp-3 text-xs text-fg-muted">{description}</span>
          ) : null}
          {extra}
        </span>
      </span>
      {mark ? (
        <ChoiceMark checked={checked} kind={kind} className="absolute top-2.5 right-2.5" />
      ) : null}
    </span>
  );
}
