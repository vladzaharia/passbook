import type { PracticeStepId } from '../contracts/scan-practice.ts';
import { SCAN_COPY } from './scan.ts';
import type { StepCopy } from './scan-practice-steps.ts';
import { BADGE_IN_COPY } from './staff-sheet.ts';

/** Desk practice (8 chapters), Greenlight practice (A to E) and Opening the Lobby screen (7 steps). `{key}` is the keys instruction, `{touch}` the touch one. */
export const OTHER_STEP_COPY = {
  'desk.find': {
    title: 'Find and check in',
    instruction: 'Type drew in Name, email or code. Open Drew. Check them in. Then undo it.',
    happened: 'Undo reverses your last check-in.',
  },
  'desk.scan': {
    title: 'Scan from anywhere',
    instruction:
      "Scan Taylor's code. No need to click the field. Then open the reader pill and tap Test scan.",
    happened: 'A scan works from anywhere on the Desk.',
  },
  'desk.problems': {
    title: 'Problems and your call',
    instruction:
      'Scan Avery, then Jordan. Open Problems. {scenario} Let in with a reason, or leave it. Mark Jordan Seen.',
    happened: 'Red has no Let in.',
  },
  'desk.whos_in': {
    title: "Who's in",
    instruction: "Open Who's in. Mark one out.",
    happened: "Who's in is the room right now.",
  },
  'desk.family': {
    title: 'Family',
    instruction: 'Find the Park family. Open it. Check in family · 4.',
    happened: 'A family goes in together, on purpose.',
  },
  'desk.notes': {
    title: 'Notes',
    instruction: 'Add a note for staff on Drew.',
    happened: 'Notes are for staff only.',
  },
  'desk.accepted': {
    title: 'Accepted passes',
    instruction: 'Open the Day pass in Accepted passes. Show the Email. Close it.',
    happened: 'Every accepted pass and its forms, one click away.',
  },
  'desk.your_turn': {
    title: 'Your turn',
    instruction: 'Scan or find any practice visitor. Do what the Desk asks. {n} left.',
    happened: 'Read each line. Do what it says.',
  },
  'approval.ask': {
    title: 'Ask',
    instruction: `Scan Casey. Tap ${SCAN_COPY.actions.askManager}.`,
    happened: 'A manager gave a Greenlight. It carries their name.',
  },
  'approval.badge': {
    title: 'Approve with your badge',
    instruction: `Scan Casey. Tap ${SCAN_COPY.actions.askManager}. Then tap ${BADGE_IN_COPY.tapOrShow}, scan your badge, read what you approve and tap ${BADGE_IN_COPY.approve.admit}.`,
    happened: 'Approved by you. It is in Activity under your name.',
  },
  'approval.remote': {
    title: 'Approve remotely',
    instruction: `Scan Casey. Tap ${SCAN_COPY.actions.askManager}. A manager approves from their own device.`,
    happened: 'Approved by them. It carries their name.',
  },
  'approval.pin': {
    title: 'Approve with your PIN',
    instruction: `Scan Casey. This time you approve. Tap ${SCAN_COPY.actions.managerPin}. Read what you approve. Pick yourself and type your own PIN.`,
    happened: 'Approved by you. It is in Activity under your name. Never tell anyone your PIN.',
  },
  'approval.your_call': {
    title: 'Your call',
    instruction: '{scenario} Approve with your PIN, or close the tray and tap Done.',
    happened: 'Approved: under your name. Closed: not approved, Casey is not let in.',
  },
  'approval.who_decides': {
    title: 'Who decides',
    instruction: 'Read the page. Then tap Next.',
    happened:
      "Door decides yellow within the door's rules. Desk adds Let in with a reason. A manager gives the Greenlight. Red is final for everyone. Grey lets nobody in.",
  },
  'approval.your_turn': {
    title: 'Your turn',
    instruction: 'Scan Casey and get a decision on it, any way. {n} left.',
    happened: 'Read the line. Do what it says.',
  },
  'kiosk.set_out': {
    title: 'Set it out',
    instruction:
      'Pair it, lock it, check the camera. Pair the tablet, then turn on Guided Access or screen pinning.',
    happened: 'This is what guests see first.',
  },
  'kiosk.guest_view': {
    title: 'What guests see',
    instruction:
      'Walk through as a guest. On the Lobby screen, tap Find me with the practice email. Tap Yes, check in.',
    happened: 'Guests check themselves in.',
  },
  'kiosk.refusal': {
    title: 'A refusal',
    instruction: 'Scan Jordan on the Lobby screen. Then scan Jordan on your device.',
    happened: 'The Lobby screen never says why. Your device does.',
  },
  'kiosk.hours': {
    title: 'When it calls you',
    instruction: 'Open Settings. Read Staffed hours.',
    happened: 'Staffed hours decide what refused guests read.',
  },
  'kiosk.help': {
    title: 'Help someone',
    instruction: "Drew's phone died. Look up Drew on your device. Check them in.",
    happened: 'Check them in at your device.',
  },
  'kiosk.close': {
    title: 'End of day',
    instruction: 'Pause it. Do not revoke it. Tap Pause on the device page.',
    happened: 'Pause at close. Revoke only a lost tablet.',
  },
  'kiosk.recover': {
    title: 'Recover',
    instruction:
      'Read three lines. Offline shows the desk line after 10 seconds. Idle asks if they are still there, then goes home. A lost tablet is revoked on the device page.',
    happened: 'Track ticked.',
  },
} as const satisfies Partial<Record<PracticeStepId, StepCopy>>;
