import type { LucideIcon } from 'lucide-react';
import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

export type Look = 'refused' | 'heads-up' | 'system' | 'ok';

const LOOK: Record<Look, string> = {
  refused: 'border-danger-border bg-danger-subtle text-danger',
  'heads-up': 'border-warning-border bg-warning-subtle text-warning',
  system: 'border-(--pk-slate-line) bg-(--pk-slate-bg) text-(--pk-slate-fg)',
  ok: 'border-success-border bg-success-subtle text-success',
};

export interface BannerBarProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  tone: string;
  look: Look;
  icon: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
}

/** Banner's bar without its tone table, so the app shell's offline bar does not load every tone's icon. */
export function BannerBar({
  tone,
  look,
  icon: Icon,
  children,
  action,
  className,
  ...rest
}: BannerBarProps) {
  return (
    <div
      role={look === 'refused' ? 'alert' : 'status'}
      data-banner={tone}
      data-look={look}
      className={cn(
        'flex min-h-8 flex-wrap items-center justify-center gap-2 border-b px-safe py-1 text-xs font-medium',
        LOOK[look],
        className,
      )}
      {...rest}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span>{children}</span>
      {action}
    </div>
  );
}
