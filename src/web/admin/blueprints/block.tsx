import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

/** A step block under the step's h2: icon and h3 title (the kit SectionHead is a fixed h4). */

export function Block({
  icon: Icon,
  title,
  id,
  children,
}: {
  icon: LucideIcon;
  title: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      data-tour={id === 'bp-logo' || id === 'bp-colour' || id === 'bp-details' ? id : undefined}
      className="flex flex-col gap-2"
    >
      <h3
        id={id}
        className="flex min-h-9 min-w-0 items-center gap-2 text-sm font-semibold text-fg-strong"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <span className="truncate">{title}</span>
      </h3>
      {children}
    </section>
  );
}
