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
 * The look of a tile: icon (or media), label, description, mark and accent ring. The button or
 * label that wraps it owns focus and behaviour; OptionTile and ChoiceGroup's tiles draw through
 * this so a tile is the same wherever it appears. `stack` (the default) puts the icon above the
 * name, as grid tiles do; `row` puts it beside, for a tile on its own line. The face fills its
 * cell, so tiles in one grid row are one height. A radio mark shows only on the checked tile.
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
  layout = 'stack',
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
  /** Under the text, outside the clamp: a tag, chips or a gate reason. */
  extra?: ReactNode;
  /** False for a tile that acts as a button: no radio or check. */
  mark?: boolean;
  layout?: 'row' | 'stack';
  /** Merged last, so a consumer's layout wins. */
  className?: string | undefined;
}) {
  const stack = layout === 'stack';
  const lead =
    media ??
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
    ) : null);
  // A check tile keeps its empty box as the target for a tick; a radio shows its dot once chosen.
  const markNode =
    mark && (kind === 'check' || checked) ? (
      <ChoiceMark
        checked={checked}
        kind={kind}
        className={cn('mt-0.5', checked && kind === 'radio' && 'wl-choice-pop')}
      />
    ) : null;
  const title = (
    <span className="line-clamp-2 text-sm font-medium text-balance text-fg-strong">{label}</span>
  );
  const text = (
    <span className={cn('flex min-w-0 flex-col gap-0.5', gated && 'opacity-60')}>
      {stack && !lead ? (
        <span className="flex items-start justify-between gap-2">
          {title}
          {markNode}
        </span>
      ) : (
        title
      )}
      {description ? (
        <span className="line-clamp-3 text-xs text-fg-muted">{description}</span>
      ) : null}
      {extra}
    </span>
  );
  return (
    <span
      className={cn(
        'flex h-full min-h-16 w-full min-w-0 gap-3 rounded-lg border p-4 pointer-coarse:min-h-11 wl-colors',
        stack ? 'flex-col' : 'items-start',
        checked
          ? 'border-accent bg-accent-subtle shadow-[inset_0_0_0_1px_var(--pk-accent)]'
          : invalid
            ? 'border-danger bg-surface-raised'
            : 'border-border-strong bg-surface-raised',
        !gated && !checked && 'group-hover:border-fg-muted',
        className,
      )}
    >
      {stack ? (
        <>
          {lead ? (
            <span className={cn('flex items-start justify-between gap-2', gated && 'opacity-60')}>
              {lead}
              {markNode}
            </span>
          ) : null}
          {text}
        </>
      ) : (
        <>
          <span className="flex min-w-0 flex-1 items-start gap-3">
            <span className={cn('contents', gated && '[&>*]:opacity-60')}>{lead}</span>
            {text}
          </span>
          {markNode}
        </>
      )}
    </span>
  );
}
