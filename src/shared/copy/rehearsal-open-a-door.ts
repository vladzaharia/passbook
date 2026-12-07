import { SCAN_COPY, SCAN_REASON_COPY } from './scan.ts';
import { SCAN_HELP_COPY } from './scan-help.ts';
import { SCAN_IDENTIFY_COPY } from './scan-identify.ts';
import { SCAN_BAR_COPY } from './scan-input-bar.ts';
import { SCAN_TRAY_COPY } from './scan-tray.ts';

const type = SCAN_BAR_COPY.type;
const done = SCAN_IDENTIFY_COPY.result.done;
const undo = SCAN_COPY.actions.undo;
const letIn = SCAN_COPY.actions.letIn;
const greenlight = SCAN_REASON_COPY.needs_approval.headline;

/** Words of the open-a-door lesson. The scanner's own labels come from its copy files. */
export const OPEN_A_DOOR_COPY = {
  title: 'Open a door',
  area: 'Scanning',
  open: {
    chapter: 'Open the scanner',
    result: 'Alex is checked in.',
    openTitle: 'Open the scanner',
    openBody: 'Press Scan as Admin on Front door. It opens in a new tab.',
    openHint: 'Find Front door under Sessions.',
    readerTitle: 'Reader chip',
    readerBody: 'A device with NFC shows this chip. No reader or camera? Type the code.',
    alexTitle: 'Check in Alex',
    alexBody: `Press ${SCAN_BAR_COPY.type}, type the email alex@example.com, then ${letIn}.`,
    alexHint: `${type} works on any device.`,
  },
  result: {
    chapter: 'Read the result',
    result: 'You read a result and undid it.',
    verdictTitle: 'The verdict',
    verdictBody: 'The card says who it is and whether they are in.',
    undoTitle: 'Undo Alex',
    undoBody: `Press ${undo} on Alex's result.`,
    undoHint: `${undo} only shows for a moment.`,
    recentTitle: 'Recent scans',
    recentBody: 'Every scan stays in Recent. Check it before you scan again.',
    againTitle: 'Check Alex in again',
    againBody: `Type the email alex@example.com in ${type}.`,
  },
  more: {
    chapter: 'Check in more people',
    result: 'Maya and Leo are checked in.',
    mayaTitle: 'Check in Maya',
    mayaBody: `Type the email maya@example.com in ${type}.`,
    letInTitle: 'Needs a Greenlight',
    letInBody: `${greenlight}: ${letIn} waits for a manager. ${done} closes a result.`,
    leoTitle: 'Check in Leo',
    leoBody: `Type the email leo@example.com in ${type}.`,
  },
  help: {
    chapter: 'Call a manager',
    result: 'You asked for a Greenlight.',
    callTitle: SCAN_HELP_COPY.requester.callManager,
    callBody: `Press ${SCAN_HELP_COPY.requester.callManager}. ${SCAN_TRAY_COPY.pin.greenlightFrom.replace('{staff}', 'a manager')} lets it through.`,
  },
  pill: {
    chapter: 'The LiveCode pill',
    result: 'You saw a LiveCode verified.',
    pillTitle: 'LiveCode pill',
    pillBody: 'A pass with a LiveCode shows its status beside the verdict.',
  },
} as const;
