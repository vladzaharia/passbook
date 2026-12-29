/** The scan machine's frozen contract (AC 3.1-3.3, SA 7.5, the B card layer): one pure `reduce(state, event, { now, id })` serves both postures. */
import type { ScanCard, ScanCounts } from '../../../shared/contracts/scan.ts';
import type { ScanDisplay } from '../../../shared/contracts/scan-display.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import type { ScanInput } from '../input/types.ts';
import type { FailCode, PinNote } from './fail.ts';

export type {
  BuddyView,
  ClientReason,
  OutcomeKind,
  ScanMachineDeps,
  ScanOutcome,
} from './types-outcome.ts';
export type { FailCode, PinNote, ScanInput };

import type { ScanOutcome } from './types-outcome.ts';

/** The member card's data: what a `ready` outcome carries. */
export type Card = ScanCard;
export type Counts = ScanCounts;

/** A Manager's PIN approval. */
export interface Approval {
  /** Absent: the PIN is matched against the org's managers. */
  staffId?: string;
  pin: string;
}

export interface Draft {
  actionId: string;
  amount: number | null;
  value?: unknown;
  /** A `set`: the card's version the staff read, so a card that moved answers `stale`. */
  expectedVersion?: number;
  override?: boolean;
  group?: boolean; // check in every pass of the scanned pass's bundle
  overrideOf?: string;
  confirmed?: boolean;
  /** A Manager's PIN approval for this one action. The PIN sheet re-sends the draft under a new key. */
  approval?: Approval;
}

export type Loop =
  | { s: 'ready'; since: number; hint: 0 | 1 | 2 | 3 }
  | {
      s: 'checking';
      input: ScanInput;
      key: string;
      since: number;
      slow: boolean;
      next: ScanInput | null;
    }
  | {
      s: 'member';
      partyReady?: true;
      partyTagCheck?: 'basic' | 'secure';
      input: ScanInput;
      card: Card;
      since: number;
      band: ScanOutcome | null;
      picker: Draft | null;
      held: ScanInput | null;
      locked: boolean;
      /** The request that opened the card: a late band applies only under the same key. */
      key?: string;
    }
  | { s: 'reviewing'; input: ScanInput; card: Card; draft: Draft; held: ScanInput | null }
  | {
      s: 'applying';
      input: ScanInput;
      card: Card | null;
      draft: Draft;
      key: string;
      since: number;
      slow: boolean;
      next: ScanInput | null;
      /** The `needs_approval` verdict a PIN was sent from, shown again when the PIN is refused. */
      retry?: ScanOutcome;
    }
  | {
      s: 'verdict';
      input: ScanInput;
      card: Card | null;
      outcome: ScanOutcome;
      since: number;
      /** Auto-dismiss deadline; null holds until a tap. */
      closeAt: number | null;
      /** Desk: when the tint and ring fade and the card stays up untinted. */
      settleAt: number | null;
      /** From here a different code replaces the verdict (T0 + NEXT_SCAN_AFTER_VERDICT). */
      openFrom: number;
      next: ScanInput | null;
      /** The request this verdict answers: a late answer replaces it only under the same key. */
      key?: string;
      /** What was sent, so a Manager's PIN can re-send the same draft (`needs_approval`). */
      draft?: Draft;
      /** The last PIN was refused: the tries the lockout leaves, or locked. */
      pin?: PinNote;
    }
  | { s: 'paused'; reason: 'idle' | 'hidden' | 'camera_lost' };

export type CameraStatus =
  | 'off'
  | 'starting'
  | 'live'
  | 'blocked'
  | 'unavailable'
  | 'decoder_failed'
  | 'disabled';

/** The result card layer (BF motion). The reducer only emits `card.rise | card.tuck | card.swap`. */
export interface CardLayer {
  phase: 'rising' | 'up' | 'tucking';
  /** The outcome's scan id, or the panel's input id: the FLIP key. */
  id: string;
  /** `panel` is the desk panel (member, reviewing, applying, approval); no tint. */
  kind: 'result' | 'panel';
}

export interface Ignore {
  sig: string;
  until: number;
  why: 'accepted' | 'refused' | 'shown';
  headline?: string;
}

export interface Unsure {
  key: string;
  sig: string;
  passId?: string;
  draft: Draft;
  at: number;
  state: 'retrying' | 'expired';
}

export interface Recent {
  scanId: string | null;
  at: number;
  outcome: ScanOutcome;
  undoable: boolean;
}

export interface ScanState {
  loop: Loop;
  /** The Start tap happened (audio, wake lock, camera). */
  started: boolean;
  camera: CameraStatus;
  overlay: null | 'lookup' | 'camera' | 'recent' | 'settings' | 'shift';
  /** Full-screen panels. `staff` is the Who's scanning? sheet (STAFF_REQUIRED or a `staff_required` session). */
  block: null | 'revoked' | 'suspended' | 'signed_out' | 'staff';
  posture: 'door' | 'desk';
  layout: 'handheld' | 'stand';
  /** The ready action: the next scans apply it. */
  armed: { actionId: string; amount: number | null; sticky: boolean } | null;
  scope: { key: string | null; direction: 'in' | 'out'; operator: string | null };
  card: CardLayer | null;
  focused: boolean;
  online: boolean;
  unsure: Unsure[];
  queue: { pending: number; oldestAt: number | null; conflicts: number };
  offline: { mode: OfflineMode; listAt: number | null; syncing: boolean };
  reader: { kind: 'none' | 'barcode' | 'nfc'; lastAt: number | null; badLayout: number };
  /** `pin`: the server asked for the signed-in person's PIN; the sheet shows until it is sent or cancelled. */
  undo: { scanId: string; key: string; since: number; pin?: { note?: PinNote } } | null;
  /** At most 20, pruned on every event. */
  ignore: Ignore[];
  /** At most 20, newest first. */
  recent: Recent[];
  counts: Counts | null;
  prefs: { holdResults: boolean; sound: boolean; sunlight: boolean; leftHand: boolean };
  lastActivity: number;
}

export type ScanEvent =
  /** `auto`: a view that starts itself (the operator's): no gesture, so no audio unlock, wake lock or camera here. */
  | { type: 'start'; auto?: boolean }
  | { type: 'scope'; scope: Partial<ScanState['scope']> }
  | { type: 'camera'; status: CameraStatus }
  | { type: 'read'; input: ScanInput }
  | { type: 'answer'; key: string; outcome: ScanOutcome; replay?: boolean }
  | {
      type: 'fail';
      privateVisit?: 'stopped' | 'submitted';
      key: string;
      error: FailCode;
      retryAfterMs?: number;
      requestId?: string;
      triesLeft?: number;
    }
  | { type: 'offline'; key: string; outcome: ScanOutcome }
  | { type: 'pick'; actionId: string }
  | { type: 'amount'; value: number | null }
  /** A `set`'s typed value. */
  | { type: 'value'; value: unknown }
  | { type: 'review' }
  | { type: 'confirm' }
  | { type: 'cancel' }
  /** "Another pass was scanned": Switch or Keep editing. */
  | { type: 'switch' }
  | { type: 'keep' }
  | { type: 'override'; actionId: string }
  | { type: 'group' } // "Check in all N": the same scan with `group: 'bundle'` under a new key
  /** The Manager PIN sheet's Approve: re-sends the same draft under a new key with `approval`. */
  | { type: 'approve'; staffId?: string; pin: string }
  | { type: 'arm'; actionId: string; amount: number | null; sticky: boolean }
  | { type: 'disarm' }
  /** `approval` is a Manager's PIN when the undo policy requires one. */
  | { type: 'undo'; scanId: string; approval?: Approval }
  | { type: 'undo.cancel' }
  | { type: 'undone'; key: string; outcome: ScanOutcome }
  | { type: 'dismiss' }
  | { type: 'tick' } // a deadline from `nextDeadline()` passed
  | { type: 'visible'; visible: boolean }
  | { type: 'focus'; focused: boolean }
  | { type: 'online'; online: boolean }
  | { type: 'queue'; pending: number; oldestAt: number | null; conflicts: number }
  | { type: 'offline.status'; listAt: number | null; syncing: boolean }
  | { type: 'overlay'; open: ScanState['overlay'] }
  | { type: 'resume' }
  | { type: 'prefs'; prefs: Partial<ScanState['prefs']> }
  | { type: 'counts'; counts: Counts }
  /** The reader setup and its health: the scanner's reader kind, and `badLayout` from the wedge source. */
  | { type: 'reader'; reader: Partial<ScanState['reader']> };

export type Tone =
  | 'ok'
  | 'reward'
  | 'heads_up'
  | 'refused'
  | 'system'
  | 'undo'
  | 'read'
  | 'identify'
  | 'mode';

export type { BuddyBeat } from './types-beats.ts';

import type { BuddyBeat } from './types-beats.ts';

export type Cmd =
  | { c: 'resolve'; key: string; input: ScanInput }
  | { c: 'act'; key: string; input: ScanInput; draft: Draft | 'auto'; continuation?: string }
  | { c: 'undo'; key: string; scanId: string; approval?: Approval }
  | { c: 'unsure.keep'; entry: Unsure }
  | { c: 'unsure.drop'; key: string }
  | {
      c: 'offline.decide';
      key: string;
      input: ScanInput;
      unverified?: boolean;
      origin?: 'identify';
    }
  | { c: 'camera'; op: 'start' | 'pause' | 'resume' | 'stop' | 'slow' }
  | { c: 'wake'; op: 'request' | 'release' }
  | { c: 'audio'; op: 'unlock' }
  | { c: 'sound'; tone: Tone }
  | { c: 'beat'; beat: BuddyBeat | 'cut' }
  | { c: 'announce'; text: string; polite: boolean }
  | { c: 'focus'; target: 'done' | 'region' | 'enter-code' | 'card-heading' | 'action' }
  | { c: 'chip'; chip: 'just_now' | 'already_open' | { same: string } }
  | { c: 'celebrate' }
  /** A stable code for the console: the scanner has no client log. */
  | { c: 'log'; code: 'scan.read.dropped' }
  /** The card layer: the view runs FLIP from the violet pass's live box. Timers stay in useScanMachine. */
  | { c: 'card.rise'; kind: CardLayer['kind']; id: string }
  | { c: 'card.tuck' }
  | { c: 'card.swap'; kind: CardLayer['kind']; id: string };

/** What `machine/present.ts` derives from (outcome, posture): the one table of presentation rules. */
export interface Presentation {
  /** The result card's tint and ring role. `none` for `ready` (the desk panel has no tint). */
  tint: 'green' | 'amber' | 'red' | 'slate' | 'none';
  /** How long the verdict holds, ms; null holds until a tap, Done or a different code. */
  hold: number | null;
  /** Whether the camera dims behind a desk panel. */
  dim: boolean;
  /** The dock: the verbs under the card. */
  dock: {
    primary: 'done' | 'redeem' | 'approve' | 'retry' | 'commit' | null;
    secondary: 'cancel' | 'back' | 'undo' | null;
    /** Focus moves here when the verdict lands. */
    focus: 'done' | 'action' | null;
  };
  card: { kind: CardLayer['kind']; rise: boolean } | null;
  tone: Tone | null;
  beat: BuddyBeat | null;
  region: 'status' | 'alert';
  announcement: string | null;
}

export interface ReduceResult {
  state: ScanState;
  cmds: Cmd[];
}

/** A rendered display on an outcome, for the UI streams' convenience. */
export type OutcomeDisplay = ScanDisplay | null;
