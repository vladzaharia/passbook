import { useEffect, useState } from 'react';
import './buddy-seat.css';
import { Buddy } from '../../ui/art/index.ts';
import { sleepLeft, sleepSeat } from '../buddy/sleep.tsx';
import { CustomerBuddy, type CustomerBuddyStatus } from '../live/customer-buddy.tsx';
import type { LayerContent, PresetId } from './content.ts';
import { DEFAULT_READER_EDGE } from './idle.ts';
import type { SlotKind } from './slots.ts';
import { slotOf } from './words.ts';

/** A scan within this long of the last swaps the pose and nothing more: no beat at a busy door. */
export const BUSY_DOOR_MS = 4000;
/** The one beat after the first frame; transform and opacity, never longer. */
export const BEAT_MS = 480;

/** The looks that start without a Buddy until a `buddy` setting turns it on: they carry their own band. */
const OFF_BY_LOOK: ReadonlySet<PresetId | undefined> = new Set<PresetId | undefined>([
  'line',
  'strip',
]);

export interface SeatInput {
  preset?: PresetId | undefined;
  /** The `buddy` display setting (M2). Absent means the look's default. */
  buddy?: boolean | undefined;
  /** A white-label screen shows no Buddy and reserves no lane. */
  whiteLabel?: boolean | undefined;
  /** Duo: the Operator screen inside has no Buddy, the Customer screen outside carries it. */
  duo?: 'inside' | 'outside' | undefined;
}

/** The one place Buddy's visibility is decided. */
export function buddyVisible(i: SeatInput): boolean {
  if (i.whiteLabel === true) return false;
  if (i.duo === 'inside') return false;
  return i.buddy ?? !OFF_BY_LOOK.has(i.preset);
}

/** The pose per state, from the poses that exist today; the held and unplugged poses follow from Rebranding. */
const STATUS: Record<SlotKind, CustomerBuddyStatus> = {
  idle: 'ready',
  reading: 'checking',
  review: 'review',
  value: 'accepted',
  partial: 'review',
  hold: 'review',
  in: 'accepted',
  out: 'checkedOut',
  desk: 'needsStaff',
  undone: 'undone',
  offline: 'needsStaff',
};

/** True when a beat should play: the last scan was a while ago and motion is welcome. */
export function beatDue(last: number | null, now: number, reduced: boolean): boolean {
  if (reduced) return false;
  return last === null || now - last >= BUSY_DOOR_MS;
}

const reducedMotion = (): boolean =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** When the last scan's beat was due; a layer remounts on every state, so the door's clock lives here. */
let lastScanAt: number | null = null;
/** Forget the door's history (a new screen, and tests). */
export function resetBusyDoor(): void {
  lastScanAt = null;
}

/** Plays the beat when a scan's layer mounts, unless the door is busy or motion is reduced. */
function useBeat(scan: boolean): boolean {
  const [beat, setBeat] = useState(false);
  useEffect(() => {
    if (!scan) return;
    const now = Date.now();
    const due = beatDue(lastScanAt, now, reducedMotion());
    lastScanAt = now;
    if (!due) return;
    setBeat(true);
    const h = setTimeout(() => setBeat(false), BEAT_MS);
    return () => clearTimeout(h);
  }, [scan]);
  return beat;
}

/**
 * The Buddy's seat on the bottom edge, reader side. CSS places it (buddy-seat.css) and `--bd-lane`
 * reserves its width; it is never in the flow, so it takes nothing from the verdict.
 */
export function BuddySeat({ c }: { c: LayerContent }) {
  const slot = slotOf(c);
  const beat = useBeat(slot.kind !== 'idle' && slot.kind !== 'reading' && c.paused !== true);
  const status = c.paused ? undefined : STATUS[slot.kind];
  const left = (c.edge ?? DEFAULT_READER_EDGE) === 'left';
  if (!buddyVisible({ preset: c.preset, buddy: c.buddy, whiteLabel: c.whiteLabel, duo: c.duo }))
    return null;
  const asleep = c.paused === true || (slot.kind === 'idle' && c.asleep === true);
  return (
    <div
      aria-hidden="true"
      className="bd-seat"
      data-side={left ? 'l' : 'r'}
      data-beat={beat ? '' : undefined}
      data-glance={slot.kind === 'idle' && !asleep ? '' : undefined}
      data-testid="mq-seat"
    >
      {asleep ? (
        <Buddy {...(left ? sleepLeft : sleepSeat)} className="cstage-buddy-art" size="xl-scan" />
      ) : status ? (
        <CustomerBuddy className="cstage-buddy-art" status={status} replay={c.replay} />
      ) : null}
    </div>
  );
}
