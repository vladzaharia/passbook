import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Switch } from './switch.tsx';

/** A step block: icon and title, an optional on/off switch at the right; children show while on. */
export function SectionHead({
  icon: Icon,
  title,
  id,
  toggle,
  children,
}: {
  icon: LucideIcon;
  title: string;
  /** Labels the section. */
  id?: string;
  toggle?: { checked: boolean; onChange: (on: boolean) => void; label: string };
  /** Collapses when the toggle is off. */
  children?: ReactNode;
}) {
  const open = toggle ? toggle.checked : true;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h4
          id={id}
          className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-strong"
        >
          <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <span className="truncate">{title}</span>
        </h4>
        {toggle ? (
          <Switch
            aria-label={toggle.label}
            checked={toggle.checked}
            onCheckedChange={toggle.onChange}
          />
        ) : null}
      </div>
      {open && children ? <div className="flex flex-col gap-2">{children}</div> : null}
    </section>
  );
}
