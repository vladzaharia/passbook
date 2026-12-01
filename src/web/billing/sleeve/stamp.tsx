import { PLAN_SLEEVE_COPY, type SleeveStampKey } from '@/shared/copy/plan-sleeve.ts';
import { useChangeCount } from '../../lib/change-count.ts';
import { cn } from '../../lib/cn.ts';
import type { Tone } from '../../lib/status.ts';
import { StatusPill } from '../../ui/status-pill.tsx';
import './ticket.css';

const TONES: Record<SleeveStampKey, Tone> = {
  paid: 'success',
  atLimit: 'danger',
  overLimit: 'warning',
  paused: 'warning',
  onHold: 'danger',
  pending: 'neutral',
};

export interface StampProps {
  state: SleeveStampKey;
  className?: string;
}

/** One status per ticket, in the stub. It plays only when the state changes, never on load. */
export function Stamp({ state, className }: StampProps) {
  const changed = useChangeCount(state);
  return (
    <span
      key={changed}
      className={cn('sl-stamp', changed > 0 && 'is-changed', className)}
      data-stamp={state}
    >
      <StatusPill status={state} tone={TONES[state]}>
        {PLAN_SLEEVE_COPY.stamp[state]}
      </StatusPill>
    </span>
  );
}
