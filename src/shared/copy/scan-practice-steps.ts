import type { PracticeStepId } from '../contracts/scan-practice.ts';
import { LIVE_CODE_COPY } from './live-code.ts';
import { SCAN_COPY, SCAN_REASON_COPY } from './scan.ts';
import { CUSTOMER_COPY } from './scan-customer.ts';
import { DEVICE_TYPE_COPY } from './scan-device-types.ts';
import { SCAN_HELP_COPY } from './scan-help.ts';
import { BADGE_IN_COPY, STAFF_SHEET_COPY } from './staff-sheet.ts';

export interface StepCopy {
  title: string;
  /** What the trainee reads and does. `{scenario}` and `{n}` are filled by the app. */
  instruction: string;
  /** The What happened line after the step. */
  happened: string;
}

/** Scanner round and its module steps (spec §3.3, §3.4). Verdict words are the app's own; none are copied here. */
export const SCANNER_STEP_COPY = {
  'scanner.start': {
    title: 'Start',
    instruction: 'Tap Start scanning.',
    happened: 'Camera and sound are on.',
  },
  'scanner.green': {
    title: 'Green',
    instruction: 'Scan Taylor.',
    happened: 'Green: let them in. Nothing to tap.',
  },
  'scanner.yellow': {
    title: 'Yellow',
    instruction: 'Scan Taylor again. Then tap Done.',
    happened: 'Yellow: read the line. Done changes nothing.',
  },
  'scanner.undo': {
    title: 'Undo',
    instruction: 'Tap Undo on Taylor.',
    happened: 'Undo: {n} minutes, this device.',
  },
  'scanner.red': {
    title: 'Red',
    instruction: 'Scan Jordan.',
    happened: 'Red: no entry. Not even a manager.',
  },
  'scanner.your_call': {
    title: 'Your call',
    instruction: '{scenario} Riley: let in or not?',
    happened: "Tonight's call decides. Ask your manager.",
  },
  'scanner.not_found': {
    title: 'Not found',
    instruction:
      'Scan the code marked Not a pass. When the red clears, tap Look up and type tay. Then close it.',
    happened: 'Look up finds people by name. Nothing changed.',
  },
  'scanner.wont_scan': {
    title: "Won't scan",
    instruction:
      "Lee's code won't read. Tap Look up. Type the pass code under it. Then tap {action}.",
    happened: 'A typed code needs an ID check.',
  },
  'scanner.manager': {
    title: 'A manager',
    instruction: `Scan Casey. Tap ${SCAN_COPY.actions.askManager}.`,
    happened: "Ask, and keep scanning. A manager's name goes on it.",
  },
  'scanner.grey': {
    title: 'Grey',
    instruction: 'Read the grey card. Then tap Next.',
    happened: 'Grey: not checked. Nobody goes in yet.',
  },
  'scanner.your_turn': {
    title: 'Your turn',
    instruction: 'Scan any practice code, in any order. {n} left.',
    happened: 'Read each line. Do what it says.',
  },
  'scanner.m_ins_outs': {
    title: 'Out',
    instruction: 'Tap In. Pick Out. Scan Taylor. Then go back to Auto.',
    happened: 'Scan on the way out when the door asks.',
  },
  'scanner.m_wrong_door': {
    title: 'Wrong door',
    instruction: 'Read the card. Send them to the right door.',
    happened: 'Say which door they need.',
  },
  'scanner.m_groups': {
    title: 'Group',
    instruction: 'Scan the Park family. Tap Check in 3 more.',
    happened: 'Count heads. Check in only who is here.',
  },
  'scanner.m_screenshots': {
    title: 'Screenshot',
    instruction: 'Read the card.',
    happened: 'A copy that was used reads Already in. Treat it as a second person.',
  },
  'scanner.m_livecode': {
    title: LIVE_CODE_COPY.name,
    instruction: 'Read each card. Verified is a live code.',
    happened: `${SCAN_REASON_COPY.rolling_static.headline}: ${SCAN_REASON_COPY.rolling_static.sub}`,
  },
  'scanner.m_marquee': {
    title: DEVICE_TYPE_COPY.names.customer,
    instruction: `They see "${CUSTOMER_COPY.refusedLine}", not your line. ${STAFF_SHEET_COPY.pause} stops it; ${STAFF_SHEET_COPY.resume} restarts. ${BADGE_IN_COPY.approve.admit} is for a badge. Stuck: ${SCAN_HELP_COPY.requester.callManager}.`,
    happened: 'Read your own line. Theirs is softer.',
  },
  'scanner.m_printed': {
    title: 'Printed ticket',
    instruction: "Scan Taylor's Card from the forms page.",
    happened: 'Every copy is the same pass.',
  },
  'scanner.m_capacity': {
    title: 'Full',
    instruction: 'Read the card. Hold the queue. Tell the manager.',
    happened: 'Full means nobody goes in.',
  },
  'scanner.m_visitors': {
    title: 'Guest',
    instruction: 'Scan Kai.',
    happened: 'Ended passes are red. Send them to the desk.',
  },
  'scanner.m_tags': {
    title: 'Tag',
    instruction: 'Read the card. Hold the tag flat.',
    happened: 'A tag that will not read: hold it flat. A lost tag: keep it.',
  },
  'scanner.m_badges': {
    title: 'Staff badge',
    instruction: 'Read the card. Do what the line says.',
    happened: 'A badge follows its own line.',
  },
  'scanner.m_counter': {
    title: 'Balance',
    instruction: 'Read the card.',
    happened: 'Read the line. It tells you what to do.',
  },
  'scanner.m_pickup': {
    title: 'Pickup',
    instruction: 'Read the card. Check ID.',
    happened: 'Check ID before they collect.',
  },
} as const satisfies Partial<Record<PracticeStepId, StepCopy>>;

/** Variants the app picks by the door's own settings. */
export const SCANNER_STEP_VARIANTS = {
  yourCallLetIn: 'Let in: recorded under your name.',
  yourCallDone: 'Done: Riley is not let in.',
  yourCallNoLetIn: 'No Let in here. Tell them when it opens.',
} as const;
