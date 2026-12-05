import { Check, CircleAlert, Clock } from 'lucide-react';
import type { z } from 'zod';
import type { BadgeStateSchema } from '@/shared/contracts/scan-badge-onboarding.ts';
import { BADGE_STATE_CHIP } from '@/shared/copy/scan-badges.ts';
import { cn } from '../lib/cn.ts';
import './credential-chip.css';
import './staff-parts.css';

export type BadgeState = z.infer<typeof BadgeStateSchema>;

const STEP = { invited: 1, claimed: 2, pin_set: 3 } as const;
const DOTS = [0, 1, 2, 3] as const;

/**
 * The badge's onboarding state. Invited, Claimed and PIN set show four round step dots; Ready is
 * green with a check; Code expired and Review are gold; no badge is a dashed outline.
 */
export function BadgeStateChip({
  state,
  noBadge = 'No badge',
  className,
}: {
  state: BadgeState | undefined;
  noBadge?: string;
  className?: string;
}) {
  const s = state ?? 'none';
  const step = s in STEP ? STEP[s as keyof typeof STEP] : 0;
  const label = s === 'none' ? noBadge : BADGE_STATE_CHIP[s];
  const lead =
    s === 'ready' ? (
      <Check aria-hidden />
    ) : s === 'code_expired' ? (
      <Clock aria-hidden />
    ) : s === 'review' ? (
      <CircleAlert aria-hidden />
    ) : step ? (
      <span className="wl-bs-dots" aria-hidden>
        {DOTS.map((n) => (
          <i key={n} data-on={n < step || undefined} />
        ))}
      </span>
    ) : null;
  return (
    <span
      className={cn('wl-bs', className)}
      data-state={s}
      data-badge-state={s}
      {...(step
        ? { role: 'img', 'aria-label': `Badge: ${label}, step ${step} of ${DOTS.length}` }
        : {})}
    >
      {lead}
      <span aria-hidden={step ? true : undefined}>{label}</span>
    </span>
  );
}
