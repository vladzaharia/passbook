import type { PracticeStepId } from '../../../shared/contracts/scan-practice.ts';
import { keyLabel, type Platform } from '../operator/keys.ts';

/** The Desk's words the coach needs that SK1 does not carry. */
export const DESK_COPY = {
  offer: 'Desk practice',
  menu: 'Practice',
  done: 'Done',
  panel: 'Desk practice',
} as const;

/** How the console is driven. The Desk round differs by mode only in the verb of each instruction. */
export type DeskInput = 'keys' | 'touch';

/** The Desk's instructions by input mode. SK1's copy stays the neutral text; these name the keys or the taps. A call step's scenario is its own line, not part of the instruction. */
export const DESK_VERBS: Partial<Record<PracticeStepId, Record<DeskInput, string>>> = {
  'desk.find': {
    keys: 'Press / and type drew. Press ↓, then ↵ to open Drew. ↵ checks in. ⌘Z undoes it.',
    touch: 'Tap Find and type drew. Tap Drew. Tap Check in. Then tap Undo.',
  },
  'desk.scan': {
    keys: "Scan Taylor's code, no need to click the field. Then open the reader pill and Test scan.",
    touch: "Scan Taylor's code. Then tap the reader pill, then Test scan.",
  },
  'desk.problems': {
    keys: 'Scan Avery, then Jordan. Press ⌥2 for Problems. Tab to Let in with a reason, or leave it. Mark Jordan Seen.',
    touch:
      'Scan Avery, then Jordan. Tap Problems. Tap Let in with a reason, or Leave it. Tap Seen on Jordan.',
  },
  'desk.whos_in': {
    keys: "Press ⌥3 for Who's in. Pick a row with ↓ and press O to mark out.",
    touch: "Tap Who's in. Tap Mark out on one.",
  },
  'desk.family': {
    keys: 'Press / and type Park. Press ↵. Check in family · 4 with ↵.',
    touch: 'Tap Find and type Park. Tap the family. Tap Check in family · 4.',
  },
  'desk.notes': {
    keys: 'Open Drew. Press N and type a note for staff. ⌘↵ saves.',
    touch: 'Open Drew. Tap Add a note, type, and tap Save.',
  },
  'desk.your_turn': {
    keys: 'Scan any practice visitor. Do what the Desk asks. {n} left.',
    touch: 'Scan any practice visitor. Do what the Desk asks. {n} left.',
  },
};

/** A keys instruction as this platform's keyboard reads: ⌘ is Ctrl and ⌥ is Alt off a Mac. */
export const platformKeys = (text: string, platform?: Platform): string =>
  text.replace(/[⌘⌥]/g, (cap) => keyLabel(cap, platform));

export const DESK_LEAVE = 'Leave it';

/** What the Problems call did, after the answer. */
export const DESK_CALL_LINES = {
  let_in: 'Recorded under your name, with why.',
  not_let_in: 'Avery stays in Problems.',
} as const;
