import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { SCAN_HANDHELD_COPY } from '../../../shared/copy/scan-handheld.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { GUEST_SENTENCES } from '../../../shared/copy/scan-practice.ts';
import { SCAN_TAG_COPY } from '../../../shared/copy/scan-tags.ts';
import type { OfflineMode } from '../../../shared/scan-offline.ts';
import { type ReasonKey, verdict } from '../../../shared/staff-training/rule.ts';
import { PACK_COPY, verdictWords } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { buddyNote, fillWith, heading, items } from './staff-kit-practice-parts.ts';
import { tagBox, tagFit } from './staff-kit-tag.ts';

const H = SCAN_HANDHELD_COPY;
const WORDS = {
  title: 'Offline',
  see: 'You will see',
  door: 'This door',
  needs: 'Needs a connection',
  back: 'Back online',
  stop: [
    'Nobody goes in on grey.',
    'Hold them. Scan again when it is back.',
    'Still grey? Tell a manager.',
  ],
  decide: ['Check the name and the photo. Then tap.', 'It saves the entry for later.'],
  list: [
    'The device checks a list saved before it dropped.',
    'Passes newer than the list are not on it.',
  ],
  dontScan: 'Do not scan them again. Check Recent.',
} as const;

const MODE_REASONS: Record<OfflineMode, ReasonKey[]> = {
  stop: ['network'],
  decide: ['offline_decide'],
  list: ['not_listed'],
};

/** Tags, two to a row, from the verdict constants. */
function tags(f: Flow, reasons: readonly ReasonKey[]): void {
  const colW = (f.g.w - 4) / 2;
  for (let i = 0; i < reasons.length; i += 2) {
    const row = reasons.slice(i, i + 2).map((r) => ({
      ...verdictWords(verdict(r), { action: 'Check in', time: '6:00 PM' }),
      tone: 'grey' as const,
    }));
    const h = Math.max(...row.map((t) => tagFit(f.page, t, colW, f.meta.size))) + 1.5;
    f.need(h);
    row.forEach((t, j) => {
      tagBox(f.page, t, f.g.x + j * (colW + 4), f.y, colW, f.meta.size);
    });
    f.y += h;
  }
}

/** Offline: what changes when the network drops, by this door's own setting. */
export function offlinePage(f: Flow, input: PracticeInput): void {
  const mode = input.door.offline;
  const mods = input.door.modules;
  const roles = input.door.setup.roles;
  f.start(WORDS.title);
  heading(f, WORDS.see);
  items(f, [
    {
      lead: 'Scanner:',
      text: mode === 'stop' ? SCAN_COPY.offline.strip : SCAN_COPY.offline.stripSaving,
    },
    ...(roles.includes('desk')
      ? [{ lead: 'Operator:', text: fillWith(OPERATOR_COPY.top.saved, { n: '3' }) }]
      : []),
  ]);
  tags(f, ['network', 'timeout']);
  heading(f, WORDS.door);
  tags(f, MODE_REASONS[mode]);
  items(f, [
    ...WORDS[mode].map((text) => ({ text })),
    ...(mode === 'stop' ? [{ text: `${PACK_COPY.say}: ${GUEST_SENTENCES.grey}` }] : []),
  ]);
  heading(f, WORDS.needs);
  items(f, [
    { text: SCAN_COPY.lookup.offline },
    ...(mods.includes('tags')
      ? [{ text: `${SCAN_TAG_COPY.needsConnection}. ${SCAN_TAG_COPY.needsConnectionSub}` }]
      : []),
    ...(roles.includes('desk') ? [{ text: OPERATOR_COPY.ready.offline }] : []),
    ...(input.lobby ? [{ text: CUSTOMER_COPY.reconnecting }] : []),
  ]);
  if (mode !== 'stop') {
    heading(f, WORDS.back);
    tags(f, ['unconfirmed', 'still_unconfirmed']);
    items(f, [
      { text: fillWith(H.queue.waiting, { n: '3' }) },
      { text: WORDS.dontScan },
      { text: fillWith(H.sheet.unsure, { n: '3' }) },
    ]);
  }
  buddyNote(f, 'ready', 'Grey never means yes.');
}
