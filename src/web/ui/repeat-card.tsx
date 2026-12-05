import { ChevronDown, Plus, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { cn } from '../lib/cn.ts';

/** A repeatable block: numbered header (title, chips, chevron), Remove when there is more than one. */
export function RepeatCard({
  n,
  title,
  placeholder,
  summary,
  emptySummary,
  open,
  onToggle,
  onRemove,
  invalid,
  autoFocus,
  children,
}: {
  n: number;
  title: string | undefined;
  /** Muted when the title is empty: "Rule 2". */
  placeholder: string;
  /** Chips shown while collapsed. */
  summary?: readonly string[];
  /** Shown when collapsed with no chips: "Nothing turned on". */
  emptySummary?: string;
  open: boolean;
  onToggle: () => void;
  /** Omit when it is the only card. */
  onRemove?: (() => void) | undefined;
  invalid?: boolean;
  /** Focus the first control when the card mounts open: pass it for a card just added. */
  autoFocus?: boolean;
  children: ReactNode;
}) {
  const body = useId();
  const name = title?.trim() || undefined;
  const bodyRef = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the mount matters
  useEffect(() => {
    if (autoFocus && open)
      bodyRef.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
  }, []);
  return (
    <div
      data-repeat-card=""
      className={cn(
        'rounded-lg border bg-surface-raised',
        invalid ? 'border-danger' : open ? 'border-border-strong' : 'border-border',
      )}
    >
      <div className="flex items-center gap-1 pr-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={body}
          onClick={onToggle}
          className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg py-2 pr-2 pl-3 text-left hover:bg-surface-hover"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border border-border bg-surface-sunken text-xs font-semibold text-fg-muted"
          >
            {n}
          </span>
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <b
              className={cn(
                'max-w-full truncate',
                name ? 'font-semibold text-fg-strong' : 'font-medium text-fg-muted',
              )}
            >
              {name ?? placeholder}
            </b>
            {open ? null : summary?.length ? (
              summary.map((s) => (
                <span
                  key={s}
                  className="rounded-full border border-border bg-surface-sunken px-2 text-xs text-fg-muted"
                >
                  {s}
                </span>
              ))
            ) : emptySummary ? (
              <span className="text-xs text-fg-muted">{emptySummary}</span>
            ) : null}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 shrink-0 text-fg-muted transition-transform duration-(--wl-dur-indicator) ease-(--wl-ease-spring) motion-reduce:transition-none',
              open && 'rotate-180',
            )}
          />
        </button>
        {onRemove ? (
          <button
            type="button"
            aria-label={`Remove ${name ?? placeholder}`}
            onClick={onRemove}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-fg-muted hover:bg-surface-hover hover:text-danger"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        ) : null}
      </div>
      <div ref={bodyRef} id={body} hidden={!open} className="grid gap-4 px-3 pt-1 pb-4">
        {children}
      </div>
    </div>
  );
}

/** The dashed "+ Add {thing}" row under the cards. */
export function AddRow({ label, onAdd }: { label: string; onAdd: () => void }) {
  return (
    <button
      type="button"
      onClick={onAdd}
      className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong font-medium text-fg-muted transition-[color,background-color,border-color] duration-(--wl-dur-hover) motion-reduce:transition-none hover:border-accent hover:bg-accent-subtle hover:text-accent-fg"
    >
      <Plus aria-hidden="true" className="size-4" />
      {label}
    </button>
  );
}

/**
 * Which card is open, for a list of RepeatCards (one open at a time). `keys` is the cards' keys in
 * order. Call `added(key)` when a card is appended: the others collapse, the new one opens and is
 * `fresh` (pass it as autoFocus). Call `removed(key)` before dropping a card: if it was open its
 * neighbour opens.
 */
export function useRepeatCards<K extends string | number>(keys: readonly K[], initial?: K) {
  const [state, setState] = useState<{
    open: K | undefined;
    fresh: K | undefined;
    /** The user collapsed the open card: do not fall back to the first. */
    closed: boolean;
  }>({ open: initial, fresh: undefined, closed: false });
  const open =
    state.open !== undefined && keys.includes(state.open)
      ? state.open
      : state.closed
        ? undefined
        : keys[0];
  const toggle = useCallback(
    (key: K) =>
      setState({ open: open === key ? undefined : key, fresh: undefined, closed: open === key }),
    [open],
  );
  const added = useCallback((key: K) => setState({ open: key, fresh: key, closed: false }), []);
  const removed = useCallback(
    (key: K) => {
      if (open !== key) return;
      const i = keys.indexOf(key);
      setState({ open: keys[i + 1] ?? keys[i - 1], fresh: undefined, closed: false });
    },
    [open, keys],
  );
  return {
    isOpen: (key: K) => open === key,
    isFresh: (key: K) => state.fresh === key,
    toggle,
    added,
    removed,
  };
}
