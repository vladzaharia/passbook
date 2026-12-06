import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { GUEST_SENTENCES } from '../../../shared/copy/scan-practice.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import { fillExample, PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { pillRow } from './staff-kit-practice-meet-ui.ts';
import { buddyNote, fillWith, heading, items } from './staff-kit-practice-parts.ts';

const R = SCAN_HELP_COPY.requester;
const WORDS = {
  asked: 'You asked',
  keep: 'Keep scanning.',
  atDevice: 'The manager is at your device',
  look: 'Look away while they type.',
  wait: 'The guest waits',
  never: 'Never',
  pinNever: 'Never say a PIN out loud. Never type it on someone else’s phone.',
  phone: 'Asked by phone or text? Come to the device.',
  lobby: 'The Lobby asks',
  lobbyLine: 'Get help reaches you the same way. The guest reads',
  manager: 'You are the manager',
  managerLine: 'Go to the device. Tap Manager PIN, pick your name, type your PIN.',
  read: 'Read Approves before you type.',
} as const;

/** Whether the door can ask for a manager: the approval module, or a Lobby with help. */
export const asksForHelp = (input: PracticeInput): boolean =>
  input.door.modules.includes('approval');

/** Ask a manager: both sides of the loop, in person. */
export function askPage(f: Flow, input: PracticeInput): void {
  f.start(SCAN_REASON_COPY.needs_approval.headline);
  const action = 'Check in';
  heading(f, WORDS.asked);
  items(f, [
    {
      text: `On ${fillExample(SCAN_REASON_COPY.needs_approval.headline)}, tap ${R.ask}. ${WORDS.keep}`,
    },
  ]);
  pillRow(f, [R.waiting, R.claimed, R.redeeming]);
  items(f, [{ lead: `${R.denied}.`, text: 'Why:' }]);
  pillRow(f, Object.values(SCAN_HELP_COPY.denyWhy));
  items(f, [
    { lead: `${R.expired}.`, text: R.askAgain },
    { text: R.noManager },
    { text: `${R.cancel}.` },
  ]);
  heading(f, WORDS.atDevice);
  items(f, [
    {
      text: `Tap ${SCAN_TRAY_COPY.pin.title}. The tray says ${fillWith(SCAN_TRAY_COPY.pin.approves, { action })}. ${SCAN_TRAY_COPY.pin.choose}, then type. ${WORDS.look}`,
    },
    { text: fillWith(SCAN_TRAY_COPY.pin.approvedBy, { staff: 'a manager' }) },
  ]);
  heading(f, WORDS.wait);
  items(f, [{ text: `${PACK_COPY.say}: ${GUEST_SENTENCES.waiting}` }]);
  if (input.door.setup.roles.includes('manager')) {
    heading(f, WORDS.manager);
    items(f, [
      { text: `${WORDS.managerLine} ${WORDS.read}` },
      { text: `${fillWith(R.doorbell, { device: 'a device' })}. ${R.notMe}?` },
    ]);
  }
  heading(f, WORDS.never);
  items(f, [{ text: WORDS.pinNever }, { text: WORDS.phone }]);
  if (input.lobby) {
    heading(f, WORDS.lobby);
    items(f, [{ text: `${WORDS.lobbyLine} ${KIOSK_COPY.help.title}.` }]);
  }
  buddyNote(f, 'wave', 'Ask, then keep scanning.');
}
