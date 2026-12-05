import type { z } from 'zod';
import type { BadgeStateSchema } from '@/shared/contracts/scan-badge-onboarding.ts';
import { BADGE_STATE_CHIP } from '@/shared/copy/scan-badges.ts';
import { Badge } from '@/web/ui/index.ts';

type BadgeState = z.infer<typeof BadgeStateSchema>;
type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const BADGE_STATE_TONE: Record<Exclude<BadgeState, 'none'>, Tone> = {
  invited: 'info',
  claimed: 'neutral',
  pin_set: 'accent',
  ready: 'success',
  code_expired: 'warning',
  review: 'danger',
};

/** The onboarding state as a chip; `none` and unknown show nothing. */
export function BadgeStateChip({ state }: { state: BadgeState | undefined }) {
  if (!state || state === 'none') return null;
  return (
    <Badge tone={BADGE_STATE_TONE[state]} data-badge-state={state}>
      {BADGE_STATE_CHIP[state]}
    </Badge>
  );
}
