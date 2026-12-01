import { type ReactNode, useEffect, useRef } from 'react';
import { cn } from '../../../../lib/cn.ts';
import { Popover, PopoverContent, PopoverTrigger } from '../../../../ui/index.ts';

export type MergeChip = {
  name: string;
  /** Small suffix, e.g. the chosen format. */
  detail?: string;
  /** Rendered as a warning chip. */
  bad?: boolean;
  /** Popover body; without it the chip is only removable. */
  panel?: ReactNode;
};

export type MergeTextProps = {
  label: string;
  /** Alternating literal runs (even) and `{{binding}}` chips (odd). */
  pieces: { value: string; key: string }[];
  placeholder: string;
  chip: (piece: string, index: number) => MergeChip;
  onRun: (index: number, text: string) => void;
  onRemove: (index: number) => void;
  onCaret: (index: number, start: number, end: number) => void;
  onBlur?: () => void;
  /** Replaces a run that must not be shown. */
  hiddenRun?: (index: number) => ReactNode | null;
  controls?: ReactNode;
  control?: { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: true };
  invalid?: boolean;
};

type Focus = { kind: 'run' | 'chip'; index: number; at: 'start' | 'end' | number };

/** One bordered box: text runs are borderless inputs, bindings are atomic chips between them. */
export function MergeText({
  label,
  pieces,
  placeholder,
  chip,
  onRun,
  onRemove,
  onCaret,
  onBlur,
  hiddenRun,
  controls,
  control,
  invalid,
}: MergeTextProps) {
  const runs = useRef(new Map<number, HTMLElement>());
  const chips = useRef(new Map<number, HTMLButtonElement>());
  const pending = useRef<Focus | null>(null);
  const focusAt = (target: Focus) => {
    pending.current = target;
    apply();
  };
  const apply = () => {
    const target = pending.current;
    if (!target) return;
    const el = (target.kind === 'run' ? runs : chips).current.get(target.index);
    if (!el) return;
    pending.current = null;
    el.focus();
    if (el instanceof HTMLInputElement) {
      const pos =
        typeof target.at === 'number'
          ? Math.min(target.at, el.value.length)
          : target.at === 'start'
            ? 0
            : el.value.length;
      el.setSelectionRange(pos, pos);
    }
  };
  const seen = useRef<string[]>(pieces.map((p) => p.key));
  useEffect(() => {
    // A chip that just appeared (inserted at the caret) hands the caret to the text after it.
    const before = new Set(seen.current);
    const fresh = pieces.findIndex((p, i) => i % 2 === 1 && !before.has(p.key));
    seen.current = pieces.map((p) => p.key);
    if (fresh > 0 && pieces.length > before.size)
      pending.current = { kind: 'run', index: fresh + 1, at: 'start' };
    apply();
  });
  const empty = pieces.length === 1 && pieces[0]?.value === '';
  // Removing a chip joins its neighbours; the caret lands where they met.
  const remove = (index: number) => {
    pending.current = { kind: 'run', index: index - 1, at: pieces[index - 1]?.value.length ?? 0 };
    onRemove(index);
  };
  return (
    <fieldset
      className={cn(
        'm-0 flex min-w-0 min-h-9 items-start gap-1 rounded-md border border-border-strong bg-(--wl-field) pr-1 text-sm text-fg wl-colors pointer-coarse:min-h-11 pointer-coarse:text-[max(16px,1rem)]',
        'hover:border-fg-muted focus-within:border-focus focus-within:outline-2 focus-within:outline-focus',
        invalid && 'border-danger',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-y-1 py-1 pl-2">
        {pieces.map(({ value, key }, index) => {
          if (index % 2 === 1) {
            const c = chip(value, index);
            const body = (
              <button
                type="button"
                ref={(el) => {
                  if (el) chips.current.set(index, el);
                  else chips.current.delete(index);
                }}
                aria-label={`Field ${c.name}`}
                className={cn(
                  'mx-0.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-sm px-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-focus',
                  c.bad ? 'bg-danger-subtle text-danger' : 'bg-accent-subtle text-accent-fg',
                )}
                onKeyDown={(event) => {
                  if (event.key === 'Backspace' || event.key === 'Delete') {
                    event.preventDefault();
                    remove(index);
                  } else if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    focusAt({ kind: 'run', index: index - 1, at: 'end' });
                  } else if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    focusAt({ kind: 'run', index: index + 1, at: 'start' });
                  }
                }}
              >
                {c.name}
                {c.detail ? <span className="font-normal opacity-80">{c.detail}</span> : null}
              </button>
            );
            return c.panel ? (
              <Popover key={key}>
                <PopoverTrigger asChild>{body}</PopoverTrigger>
                <PopoverContent className="grid w-64 gap-3">{c.panel}</PopoverContent>
              </Popover>
            ) : (
              <span key={key}>{body}</span>
            );
          }
          const hidden = hiddenRun?.(index);
          if (hidden)
            return (
              // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys step through the runs
              <span
                key={key}
                tabIndex={-1}
                ref={(el) => {
                  if (el) runs.current.set(index, el);
                  else runs.current.delete(index);
                }}
                className="outline-hidden"
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === 'ArrowLeft' && index > 0) {
                    event.preventDefault();
                    focusAt({ kind: 'chip', index: index - 1, at: 'end' });
                  } else if (event.key === 'ArrowRight' && index < pieces.length - 1) {
                    event.preventDefault();
                    focusAt({ kind: 'chip', index: index + 1, at: 'start' });
                  }
                }}
              >
                {hidden}
              </span>
            );
          const last = index === pieces.length - 1;
          return (
            <input
              key={key}
              ref={(el) => {
                if (el) runs.current.set(index, el);
                else runs.current.delete(index);
              }}
              {...(index === 0 ? control : {})}
              aria-label={index === 0 ? undefined : `${label} text ${index / 2 + 1}`}
              placeholder={empty ? placeholder : undefined}
              value={value}
              style={{ width: last || empty ? undefined : `${Math.max(value.length, 0) + 0.5}ch` }}
              className={cn(
                'h-7 min-w-1 border-0 bg-transparent p-0 text-fg outline-hidden placeholder:text-(--wl-placeholder)',
                last || empty ? 'min-w-16 flex-1' : 'max-w-full',
                !last && value === '' && 'w-1',
              )}
              onChange={(event) => onRun(index, event.target.value)}
              onSelect={(event) =>
                onCaret(
                  index,
                  event.currentTarget.selectionStart ?? value.length,
                  event.currentTarget.selectionEnd ?? value.length,
                )
              }
              onBlur={onBlur}
              onKeyDown={(event) => {
                const el = event.currentTarget;
                const collapsed = el.selectionStart === el.selectionEnd;
                if (!collapsed || event.nativeEvent.isComposing) return;
                if (el.selectionStart === 0 && index > 0) {
                  if (event.key === 'Backspace') {
                    event.preventDefault();
                    remove(index - 1);
                  } else if (event.key === 'ArrowLeft') {
                    event.preventDefault();
                    focusAt({ kind: 'chip', index: index - 1, at: 'end' });
                  }
                }
                if (el.selectionStart === value.length && index < pieces.length - 1) {
                  if (event.key === 'Delete') {
                    event.preventDefault();
                    remove(index + 1);
                  } else if (event.key === 'ArrowRight') {
                    event.preventDefault();
                    focusAt({ kind: 'chip', index: index + 1, at: 'start' });
                  }
                }
              }}
            />
          );
        })}
      </div>
      <div className="flex shrink-0 items-center gap-0.5 self-center">{controls}</div>
    </fieldset>
  );
}
