import { ArrowUpRight } from 'lucide-react';
import { Button } from '../button.tsx';

export interface GroupGateProps {
  /** "Included from Backstage". The caller derives it from entitlements; the kit only shows it. */
  label: string;
  /** The group's name, so the row says what is gated. */
  title: string;
  /** "Upgrade to Backstage" or "Compare plans"; absent for a viewer who cannot act. */
  actionLabel?: string;
  onAction?: () => void;
}

/** A plan-gated group: visible, explained, with no controls to disable. */
export function GroupGate({ label, title, actionLabel, onAction }: GroupGateProps) {
  return (
    <section
      aria-label={title}
      data-gate
      className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3"
    >
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-fg-strong">{title}</h3>
        <p className="text-sm text-fg-muted">{label}</p>
      </div>
      {actionLabel && onAction ? (
        <Button
          variant="outline"
          size="sm"
          onClick={onAction}
          iconEnd={<ArrowUpRight aria-hidden />}
        >
          {actionLabel}
        </Button>
      ) : null}
    </section>
  );
}
