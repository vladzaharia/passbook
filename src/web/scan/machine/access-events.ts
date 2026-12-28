/**
 * What WP-J adds to the machine without touching the frozen `types.ts`: two events, a draft field,
 * a resolved outcome, and the three access beats. `types.ts` takes them in the next contract PR;
 * until then the casts below are the only place that knows.
 */
import type { AssignEvent } from './assign-state.ts';
import type { BundleEvent } from './bundle-peek.ts';
import type { IdentifyEvent } from './identify-state.ts';
import type { BuddyBeat, Draft, ScanEvent, ScanOutcome } from './types.ts';

export type AccessBeat = 'gate' | 'bye' | 'relent';

/** `BuddyBeat` has no access beats yet. The view passes the name through to the buddy as a string. */
export const accessBeat = (beat: AccessBeat): BuddyBeat => beat as unknown as BuddyBeat;

/** Check in more landed: the buddy counts the people it added. Beyond `BuddyBeat`, as the access beats are. */
export const COUNT_BEAT = 'count' as unknown as BuddyBeat;

export type AccessEvent =
  | { type: 'ticket.confirm'; ticketProof: string }
  /** The dock's Tap in, Tap out: an explicit direction on a held scan, past the turnaround guard. */
  | { type: 'turn'; direction: 'in' | 'out' }
  /** The hub's `resolved` for a scan this device was refused: a desk let the person in. */
  | {
      type: 'resolved';
      of: string;
      outcome: ScanOutcome;
      by: { staff: string | null; device: string | null };
    };

export type MachineEvent =
  | { type: 'offer.open'; scanId: string }
  | ScanEvent
  | AccessEvent
  | AssignEvent
  | BundleEvent
  | IdentifyEvent;

export type DirectionDraft = Draft & { direction?: 'in' | 'out' };

/** An outcome a desk turned: who let them in. */
export type ResolvedOutcome = ScanOutcome & { resolvedBy?: string };

export const isAccessEvent = (event: ScanEvent | AccessEvent): event is AccessEvent =>
  event.type === 'ticket.confirm' || event.type === 'turn' || event.type === 'resolved';
