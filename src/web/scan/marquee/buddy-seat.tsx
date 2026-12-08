import { useContext, useEffect, useState } from 'react';
import './buddy-seat.css';
import './buddy-band.css';
import { Buddy, type BuddyAim, type WalletMood } from '../../ui/art/index.ts';
import { aim, hold, unplugged } from '../buddy/poses.tsx';
import { sleepLeft, sleepSeat } from '../buddy/sleep.tsx';
import type { LayerContent, PresetId } from './content.ts';
import { DEFAULT_READER_EDGE, type ReaderEdge } from './idle.ts';
import { newSeatDoor, SeatDoorContext } from './seat-door.ts';
import type { SlotKind } from './slots.ts';
import { slotOf } from './words.ts';

/** A scan within this long of the last swaps the pose and nothing more: no beat at a busy door. */
export const BUSY_DOOR_MS = 4000;
/** The one beat after the first frame; transform and opacity. The seat's CSS caps each beat at 480 ms. */
const SAME_SCAN_MS = 250;

/** The looks that start without a Buddy until a `buddy` setting turns it on: they carry their own band. */
const OFF_BY_LOOK: ReadonlySet<PresetId | undefined> = new Set<PresetId | undefined>([
  'line',
  'strip',
]);

/** Line and Strip carry their Buddy inside the band, at the reader end, not in the corner seat. */
export const inBand = (preset: PresetId | undefined): boolean => OFF_BY_LOOK.has(preset);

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

/** Idle aims toward the reader's edge; the hold and offline states use their own poses (below). */
export const aimOf = (edge: ReaderEdge | undefined): BuddyAim => {
  const e = edge ?? DEFAULT_READER_EDGE;
  return e === 'none' ? 'top' : e;
};

/** What Buddy shows per state: pose, mood (never sad at a door) and the one beat after frame 0. */
export interface SeatPose {
  pose: string;
  mood: WalletMood;
  beat?: string;
}
// No card prop: the kit hides the violet pass for it (art-wallet.css:297), and no card tucks here.

const REST = 'rest';
export const POSE_OF: Record<Exclude<SlotKind, 'idle'>, SeatPose> = {
  reading: { pose: 'lock', mood: 'flat' },
  review: { pose: 'compare', mood: 'curious' },
  value: { pose: REST, mood: 'happy', beat: 'hop' },
  in: { pose: REST, mood: 'happy', beat: 'hop' },
  out: { pose: REST, mood: 'happy', beat: 'bye' },
  partial: { pose: REST, mood: 'curious', beat: 'tilt' },
  hold: { pose: 'hold', mood: 'flat', beat: 'nod' },
  desk: { pose: 'sorry', mood: 'flat', beat: 'dip' },
  undone: { pose: REST, mood: 'flat', beat: 'rewind' },
  offline: { pose: 'unplugged', mood: 'flat', beat: 'droop' },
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

/**
 * Whether this layer's beat is due, decided once at mount so the pose and beat are props on frame 0.
 * The door's history is the screen's (`SeatDoorContext`, on its injected clock), as a layer remounts
 * on every state.
 */
function useBeatDue(scan: boolean): boolean {
  const ctx = useContext(SeatDoorContext);
  const [own] = useState(() => newSeatDoor());
  const door = ctx ?? own;
  const [due] = useState(() => {
    if (!scan) return false;
    const now = door.clock.now();
    // The same scan remounting the layer (its replay key moves a tick later) keeps its beat.
    if (door.lastScanAt !== null && now - door.lastScanAt < SAME_SCAN_MS) return door.lastDue;
    return beatDue(door.lastScanAt, now, reducedMotion());
  });
  useEffect(() => {
    if (!scan) return;
    door.lastScanAt = door.clock.now();
    door.lastDue = due;
  }, [scan, due, door]);
  return due;
}

/**
 * The Buddy's seat on the bottom edge, reader side. CSS places it (buddy-seat.css) and `--bd-lane`
 * reserves its width; it is never in the flow, so it takes nothing from the verdict.
 */
export function BuddySeat({ c }: { c: LayerContent }) {
  const slot = slotOf(c);
  const verdict = slot.kind !== 'idle' && slot.kind !== 'reading' && c.paused !== true;
  const due = useBeatDue(verdict);
  const left = (c.edge ?? DEFAULT_READER_EDGE) === 'left';
  if (!buddyVisible({ preset: c.preset, buddy: c.buddy, whiteLabel: c.whiteLabel, duo: c.duo }))
    return null;
  const asleep = c.paused === true || (slot.kind === 'idle' && c.asleep === true);
  const awake = slot.kind === 'idle' && !asleep;
  return (
    <div
      aria-hidden="true"
      className="bd-seat"
      data-side={left ? 'l' : 'r'}
      {...(inBand(c.preset) ? { 'data-band': '' } : {})}
      data-glance={awake ? '' : undefined}
      data-testid="mq-seat"
    >
      {asleep ? (
        <Buddy {...(left ? sleepLeft : sleepSeat)} className="cstage-buddy-art" size="xl-scan" />
      ) : awake ? (
        <Buddy
          {...aim(aimOf(c.edge))}
          beat={undefined}
          className="cstage-buddy-art"
          size="xl-scan"
          immediate
        />
      ) : (
        <StateBuddy
          kind={
            (slot.kind === 'in' && c.partial ? 'partial' : slot.kind) as Exclude<SlotKind, 'idle'>
          }
          due={due}
          replay={c.replay}
        />
      )}
    </div>
  );
}

function StateBuddy({
  kind,
  due,
  replay,
}: {
  kind: Exclude<SlotKind, 'idle'>;
  due: boolean;
  replay: number | undefined;
}) {
  const p = POSE_OF[kind];
  const base = kind === 'hold' ? hold : kind === 'offline' ? unplugged : { scene: 'scan' as const };
  return (
    <Buddy
      {...base}
      className="cstage-buddy-art"
      size="xl-scan"
      mood={p.mood}
      pose={p.pose}
      beat={due ? p.beat : undefined}
      immediate
      replay={replay}
    />
  );
}
