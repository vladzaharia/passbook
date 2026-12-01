import { ChevronsUpDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';

/** Search shows from this many choices up, on every surface. */
export const PICKER_SEARCH_MIN = 7;

export const PICKER_TRIGGER =
  'flex h-11 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-border bg-surface-page px-2 text-left wl-colors hover:bg-state-hover-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus pointer-coarse:h-12';

/** "Sandbox · Test": the kind, then the mode (Test warns, Live is plain). */
export function PickerMeta({ kind, mode }: { kind: string; mode?: 'test' | 'live' | undefined }) {
  return (
    <span className="block truncate text-xs text-fg-muted">
      {kind}
      {mode ? (
        <>
          {' · '}
          <span className={cn('font-medium', mode === 'test' && 'text-warning')}>
            {mode === 'test' ? 'Test' : 'Live'}
          </span>
        </>
      ) : null}
    </span>
  );
}

/** Icon, name, an optional meta line and the chevron: the trigger's content. */
export function PickerFace({
  icon,
  name,
  placeholder = 'Choose an organization',
  meta,
  hint,
}: {
  icon?: ReactNode;
  name: string | undefined;
  placeholder?: string;
  meta?: ReactNode;
  hint?: string;
}) {
  return (
    <>
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {icon}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              'block truncate text-sm',
              name ? 'font-medium text-fg-strong' : 'text-fg-subtle',
            )}
          >
            {name ?? placeholder}
          </span>
          {meta}
          {hint ? <span className="sr-only">, {hint}</span> : null}
        </span>
      </span>
      <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-fg-muted" />
    </>
  );
}
