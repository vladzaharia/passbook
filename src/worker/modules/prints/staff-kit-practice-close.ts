import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { SESSION_ENDED_COPY } from '../../../shared/copy/scan-ended.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';
import { PAUSED_COPY } from '../../../shared/copy/scan-paused.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { pillRow } from './staff-kit-practice-meet-ui.ts';
import { buddyNote, fillWith, heading, items } from './staff-kit-practice-parts.ts';

const SHIFT = SCAN_HANDHELD_COPY.shift;
const WORDS = {
  title: 'Close of the shift',
  before: 'Before you go',
  end: 'End shift',
  after: 'Then',
  see: 'You might see',
  happened: 'Something happened',
} as const;

/** Close of the shift: what to check, the End shift sheet, and the screens that follow. */
export function closePage(f: Flow): void {
  f.start(WORDS.title);
  const n = '3';
  heading(f, WORDS.before);
  items(
    f,
    [
      { text: fillWith(SCAN_HANDHELD_COPY.queue.waiting, { n }) },
      { text: fillWith(SHIFT.pending, { n }) },
      { text: SCAN_HANDHELD_COPY.queue.notConfirmedNote },
    ],
    'tick',
  );
  heading(f, WORDS.end);
  items(f, [{ lead: `${SHIFT.ending}`, text: `${SHIFT.end} · ${SHIFT.keep}` }], 'dot');
  pillRow(f, [SHIFT.end, SHIFT.keep, SHIFT.endNote]);
  heading(f, WORDS.after);
  items(f, [
    {
      text: `${SCAN_COPY.closed.headline}. ${fillWith(SCAN_COPY.closed.opens, { when: '6:00 PM' })}`,
    },
    { text: SESSION_ENDED_COPY.line },
  ]);
  heading(f, WORDS.see);
  items(f, [
    { text: SESSION_ENDED_COPY.title },
    { text: PAUSED_COPY.fallback },
    { text: SCAN_COPY.undo.tooLate },
  ]);
  heading(f, WORDS.happened);
  pillRow(f, [
    SCAN_HELP_COPY.shift.reauth,
    SCAN_HELP_COPY.shift.extend,
    SCAN_HELP_COPY.shift.lockNow,
    SCAN_HELP_COPY.shift.signOut,
  ]);
  buddyNote(f, 'happy', 'Ending a shift never unpairs the device.');
}
