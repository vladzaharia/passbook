import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';

export interface ReviewRow {
  icon?: LucideIcon | undefined;
  /** A person or entity art instead of the icon. */
  avatar?: ReactNode;
  title: ReactNode;
  line?: ReactNode;
  /** Right side: "New · Admit One". */
  meta?: ReactNode;
  mono?: boolean;
}

/** One line of a review band: a 32 px tile, a bold title, a muted meaning and optional meta. */
export function ReviewRowView({ row }: { row: ReviewRow }) {
  const Icon = row.icon;
  return (
    <li className="@container flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      {row.avatar ? (
        <span className="inline-flex size-8 shrink-0 items-center justify-center">
          {row.avatar}
        </span>
      ) : Icon ? (
        <span
          aria-hidden="true"
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-surface-sunken text-fg-muted"
        >
          <Icon className="size-4" />
        </span>
      ) : null}
      <span className="min-w-0 flex-1 basis-40">
        <span className={cn('block font-medium text-fg-strong', row.mono && 'font-mono text-xs')}>
          {row.title}
        </span>
        {row.line ? <span className="block text-xs text-fg-muted">{row.line}</span> : null}
      </span>
      {row.meta ? (
        <span className="ml-auto text-xs whitespace-nowrap text-fg-muted max-sm:ml-11 max-sm:w-full">
          {row.meta}
        </span>
      ) : null}
    </li>
  );
}
