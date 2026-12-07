import type { ScanHelpErrorCode } from '../contracts/scan-help.ts';
import type { NoteErrorCode } from '../contracts/scan-history.ts';
import type { IdentifyErrorCode } from '../contracts/scan-identify.ts';
import { LIVE_CODE_COPY } from './live-code.ts';

type HelpNoteErrorCode = Extract<ScanHelpErrorCode, 'HELP_NOTE_DEVICE' | 'HELP_CLOSED'>;

/** Scanner and Console words for Look up mode (code id `identify`) and staff notes. `{name}` marks a value. */
export const SCAN_IDENTIFY_COPY = {
  mode: { checkIn: 'Check in', identify: 'Look up' },
  status: '◆ Look up',
  stageTag: 'Look up',
  hint: 'Scans show the record',
  flash: {
    on: 'Look up on',
    onSub: "Scans won't check anyone in",
    off: 'Look up turned off',
  },
  result: {
    title: 'Looked up',
    checkInNow: 'Check in now',
    checkInAgain: 'Check in again',
    addNote: 'Add note',
    done: 'Done',
    openInConsole: 'Open in Console',
    openRecord: 'Open record',
  },
  facts: {
    inNow: 'In now · since {time}',
    notInToday: 'Not in today',
    codeNotUsed: 'Code not used',
    liveCode: LIVE_CODE_COPY.name,
    passNotShared: 'Pass not shared',
  },
  notFound: {
    headline: 'No match',
    sub: "This code isn't a pass here.",
    search: 'Search',
  },
  checked: { stamp: 'from Look up', still: 'Still in Look up' },
  offline: {
    roster: 'Offline roster · {time}',
    needsConnection: 'Needs a connection',
    namesNeedConnection: 'Name and notes need a connection',
    listedValid: 'On the roster · valid',
    usedToday: 'Used today',
  },
  notes: {
    saved: 'Note saved',
    savedOffline: 'Saved offline',
    pending: 'Sends when online',
  },
  activity: {
    kind: 'Looked up',
    checkedInFrom: 'Checked in · from Look up',
    filter: 'Look up',
  },
  setting: {
    label: 'Look up',
    off: 'Off',
    allowed: 'Allowed',
    default: 'Starts in Look up',
    notForKiosks: 'Not for Lobby',
    staff: 'Look up',
  },
  errors: {
    IDENTIFY_NOT_ALLOWED: 'Look up is off for you here. Ask a manager to turn it on.',
    IDENTIFY_DEVICE: "This device can't look up. Use a scanner or operator device.",
    IDENTIFY_KEY_REUSED: 'That request was already used for another read. Scan again.',
    IDENTIFY_ORIGIN: 'That record is out of date. Scan again, then check in.',
    NOTE_DEVICE: "This device can't add notes. Use a scanner or operator device.",
    NOTE_TARGET: 'Note not saved: the code is not a pass here.',
    NOTE_HOLDER_CHANGED: 'Note not saved: the pass changed hands.',
    HELP_NOTE_DEVICE: "This device can't add notes to a request. Use a scanner or operator device.",
    HELP_CLOSED: 'Note not sent: the request is closed.',
  } satisfies Record<IdentifyErrorCode | NoteErrorCode | HelpNoteErrorCode, string>,
} as const;
