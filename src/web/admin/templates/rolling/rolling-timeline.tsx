import { type Cadence, TIMELINE_S } from './rolling-leeway.ts';

const MOVE =
  'transition-[width] duration-(--wl-dur-enter) ease-(--wl-ease-move) motion-reduce:transition-none';

/**
 * The last two hours of steps: the accepted window outlined, the current step filled, a mark at
 * now. Decorative; the line above it says the same in words.
 */
export function RollingTimeline({ cadence }: { cadence: Cadence }) {
  const cells = Math.max(1, Math.round(TIMELINE_S / cadence.periodS));
  const pct = (n: number) => `${(Math.min(n, cells) / cells) * 100}%`;
  return (
    <div aria-hidden className="relative h-3.5" data-cells={cells}>
      <div className="absolute inset-0 flex gap-px">
        {Array.from({ length: cells }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed cells with no identity
          <span key={i} className="h-full min-w-px flex-1 rounded-[2px] bg-state-hover-tint" />
        ))}
      </div>
      <div
        data-part="accepted"
        className={`absolute inset-y-0 right-0 rounded-sm border-2 border-accent bg-accent-subtle ${MOVE}`}
        style={{ width: pct(cadence.acceptedSteps) }}
      />
      <div
        data-part="now"
        className={`absolute inset-y-0 right-0 rounded-r-sm border-l-2 border-fg-strong bg-accent ${MOVE}`}
        style={{ width: pct(1) }}
      />
    </div>
  );
}
