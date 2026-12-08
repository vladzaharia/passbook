/** Reducer plumbing shared by the reduce-*.ts files. Not part of the frozen contract. */
import type { ScanInput } from '../input/types.ts';
import type { AssignState, AssignStrip, PendingRequest } from './assign-state.ts';
import type { IdentifyState } from './identify-state.ts';
import type { PassIdent } from './same-pass.ts';
import type {
  Cmd,
  Draft,
  Ignore,
  Loop,
  ScanEvent,
  ScanMachineDeps,
  ScanOutcome,
  ScanState,
} from './types.ts';

/** A pipelined request (speed C2): in flight beside the loop's own, answered or failed out of order. */
export interface Pipe {
  input: ScanInput;
  key: string;
  since: number;
  /** What went out with it: a later arm or disarm does not change what a needs_approval re-sends. */
  draft: Draft | 'auto';
  /** The reply that landed before its turn to show. */
  reply: Extract<ScanEvent, { type: 'answer' | 'fail' }> | null;
}

/**
 * `ScanState` plus the private clocks the reducer needs. Every extra is optional, so a plain
 * `ScanState` (a fixture, a persisted snapshot) is a valid input.
 */
export interface MachineState extends ScanState {
  /** When `card.phase` last changed. */
  cardAt?: number;
  /** When the loop entered `paused`. */
  pausedAt?: number;
  /** The stream was stopped after a long pause: resume must start it again. */
  released?: boolean;
  /** A stand already dropped to 4 decodes/s for this quiet spell. */
  slowed?: boolean;
  /** A read arrived while `paused`: after its verdict the loop returns to that pause. */
  pausedReason?: 'hidden' | 'camera_lost';
  /** The assign loop (tags): open from the menu, a result card, an unknown tag or an admin's request. */
  assign?: AssignState | null;
  /** What the strip says after an assign card closed. */
  assignStrip?: AssignStrip | null;
  /** The second request in flight; its verdict shows after the loop's own, in read order. */
  pipe?: Pipe | null;
  /** An admin's request waiting for this scanner, or showing. */
  tagRequest?: PendingRequest | null;
  /** Look up: absent means check-in. */
  identify?: IdentifyState;
  /** A single-read Code 128 the server did not know: red waits for a confirming read (speed C1). */
  unknownWait?: { input: ScanInput; outcome: ScanOutcome; key: string; at: number } | null;
  /** Which signatures resolved to which pass, and when each pass was last read (INPUTS 3.2). */
  ident?: PassIdent;
  /** The verdict a read cut in; a same-pass answer for that read puts it back untouched (INPUTS 3.3). */
  verdictHold?: { inputId: string; loop: Loop; ignore: Ignore[]; overlay: ScanState['overlay'] };
}

export interface Out {
  state: MachineState;
  cmds: Cmd[];
}

export type Env = ScanMachineDeps;

export const same = (state: MachineState): Out => ({ state, cmds: [] });
export const out = (state: MachineState, cmds: Cmd[] = []): Out => ({ state, cmds });
