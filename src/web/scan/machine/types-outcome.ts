/** The outcome the machine shows, the buddy's view and the reducer's inputs: moved out of `types.ts` to keep it small. */
import type { ScanOutcome as ServerOutcome } from '../../../shared/contracts/scan.ts';
import type { BuddyBeat } from './types-beats.ts';

export type OutcomeKind = ServerOutcome['kind'] | 'system' | 'queued';

/** Client-only reasons. A reason the client does not know renders as a generic refusal. */
export type ClientReason =
  | 'network'
  | 'timeout'
  | 'unconfirmed'
  | 'still_unconfirmed'
  | 'server'
  | 'rate_limited'
  | 'forbidden'
  | 'saved_offline'
  | 'offline_decide'
  | 'quad_listed'
  | 'not_listed'
  | 'add_link';

/** The server's outcome, widened by the client-only kinds `system` and `queued`. */
export interface ScanOutcome extends Omit<ServerOutcome, 'kind' | 'reason'> {
  kind: OutcomeKind;
  reason: ServerOutcome['reason'] | ClientReason | null;
  /** Decided on the device: no request was made. */
  local?: boolean;
  requestId?: string;
  retryAfterMs?: number;
}

/** What the buddy view reads (`seat` left the machine: one dock seat). */
export interface BuddyView {
  pose: 'rest' | 'aim' | 'sorry' | 'pair' | 'cover';
  mood: 'neutral' | 'happy' | 'curious' | 'sad' | 'flat';
  beat: BuddyBeat | null;
  /** Re-keyed per verdict so a beat replays. */
  key: string;
  /** The result card is rising or up (`in`) or tucking (`out`). */
  card: 'in' | 'out';
}

export interface ScanMachineDeps {
  now: number;
  privateReview?: boolean;
  id: () => string;
}
