import type { Cadence } from './rolling-cadence.ts';

/** The span the timeline draws, in seconds: room for Apple's 90 min window and a step either side. */
export const TIMELINE_S = 7200;
/** At most this many cells, so a 60 s interval still fits a 390 px phone: short steps are grouped. */
export const MAX_CELLS = 24;

const MOVE =
  'transition-[left,width] duration-(--wl-dur-enter) ease-(--wl-ease-move) motion-reduce:transition-none';

/** The timeline's geometry, in percent of its width; the right edge is the last future step accepted. */
export function timelineLayout(c: Cadence) {
  const steps = Math.round(TIMELINE_S / c.periodS);
  const cells = Math.ceil(steps / Math.ceil(steps / MAX_CELLS));
  const pct = (s: number) => (s / TIMELINE_S) * 100;
  const futureS = c.futureSteps * c.periodS;
  return {
    cells,
    accepted: { width: pct((c.pastSteps + 1) * c.periodS + futureS) },
    now: { right: pct(futureS), width: pct(c.periodS) },
  };
}

/**
 * Two hours of steps: the accepted window outlined (past steps, the current one filled, and the
 * future steps a fast phone clock may show). Decorative; the line above it says the same in words.
 */
export function RollingTimeline({ cadence }: { cadence: Cadence }) {
  const { cells, accepted, now } = timelineLayout(cadence);
  return (
    <div
      aria-hidden
      className="relative h-3.5"
      data-cells={cells}
      data-past={cadence.pastSteps}
      data-future={cadence.futureSteps}
    >
      <div className="absolute inset-0 flex gap-px">
        {Array.from({ length: cells }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed cells with no identity
          <span key={i} className="h-full min-w-px flex-1 rounded-[2px] bg-state-hover-tint" />
        ))}
      </div>
      <div
        data-part="accepted"
        className={`absolute inset-y-0 right-0 rounded-sm border-2 border-accent bg-accent-subtle ${MOVE}`}
        style={{ width: `${accepted.width}%` }}
      />
      <div
        data-part="now"
        className={`absolute inset-y-0 min-w-1 rounded-[2px] bg-accent ${MOVE}`}
        style={{ right: `${now.right}%`, width: `${now.width}%` }}
      />
    </div>
  );
}
