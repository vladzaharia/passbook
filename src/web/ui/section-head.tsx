import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Switch } from './switch.tsx';

/**
 * A step block: icon and title, a short fact (`meta`, "12 inside now") and an optional on/off switch
 * at the right; children show while on.
 */
export function SectionHead({
  icon: Icon,
  title,
  id,
  meta,
  toggle,
  children,
  'data-tour': tour,
}: {
  icon: LucideIcon;
  title: string;
  /** Labels the section. */
  id?: string;
  /** A short fact beside the switch: a count, a state. */
  meta?: ReactNode;
  toggle?: { checked: boolean; onChange: (on: boolean) => void; label: string };
  /** Collapses when the toggle is off. */
  children?: ReactNode;
  /** The lesson target id (`data-tour`). */
  'data-tour'?: string;
}) {
  const open = toggle ? toggle.checked : true;
  return (
    <section aria-labelledby={id} data-tour={tour} className="flex flex-col gap-2">
      <div className="flex min-h-9 items-center justify-between gap-3">
        <h4
          id={id}
          className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fg-strong"
        >
          <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <span className="truncate">{title}</span>
        </h4>
        {meta || toggle ? (
          <div className="flex shrink-0 items-center gap-3">
            {meta ? (
              <span data-section-meta="" className="text-xs text-fg-muted">
                {meta}
              </span>
            ) : null}
            {toggle ? (
              <Switch
                aria-label={toggle.label}
                checked={toggle.checked}
                onCheckedChange={toggle.onChange}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      {open && children ? <div className="flex flex-col gap-2">{children}</div> : null}
    </section>
  );
}
