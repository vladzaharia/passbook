import { GUEST_SENTENCES } from '../../../shared/copy/scan-practice.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import { RULE, verdict } from '../../../shared/staff-training/rule.ts';
import { barNote, phone } from './staff-kit-draw-fb.ts';
import {
  buddyFit,
  codeGrid,
  codeStrip,
  columns,
  groupUnit,
  personaOf,
  tagUnit,
  type Unit,
} from './staff-kit-fb-cols.ts';
import { GREENLIGHT, greenlit } from './staff-kit-fb-greenlight.ts';
import { isWaivable, verdictsOf } from './staff-kit-fb-says.ts';
import { phoneRow, pinScreen, scanScreen } from './staff-kit-fb-screens.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { PACK_COPY, verdictWords } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { codeDrawing, type Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { fillWith } from './staff-kit-practice-parts.ts';
import { personaLabel } from './staff-kit-practice-rounds.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { typeStyle } from './staff-kit-tokens.ts';

export const RED_COPY = {
  noOne: 'No one lets it in',
  pinInPerson: 'Greenlight, in person',
  thenWord: 'Then',
  thenLine: 'A manager fixes the pass in the Console. The scan stays red.',
  you: 'You',
  manager: 'Manager',
  theirPin: 'Their PIN, at your device.',
  never: 'Never by phone or text.',
  comes: 'The manager comes to the device.',
  kind: 'Kind words, same answer.',
} as const;

/** The practice codes this page prints: the reds a practice pass gives. */
const CODED: PersonaId[] = ['p2', 'p8', 'p4'];

/** Red: no entry. What is final, what a manager can let in at the device, and the codes to try. */
export function redPage(f: Flow, input: PracticeInput): void {
  f.start(PACK_COPY.red, true, MEET_COPY.part.real);
  chip(f, TABLE_COPY.read);
  const acc = ruleColor(f.meta);
  const r = RULE.find((x) => x.tone === 'red');
  if (!r) throw new Error('no red rule row');
  const red = verdictsOf(f, input, 'red');
  const fin = red.filter((v) => !isWaivable(v));
  const can = red.filter(isWaivable);
  const template = input.templates[0]?.name ?? 'Pass';
  const voided = verdictWords(verdict('voided'), { template });
  const cap = typeStyle('caption', f.meta.size);
  const eb = typeStyle('eyebrow', f.meta.size);
  const quote = { ...typeStyle('action', f.meta.size) };
  const units: Unit[] = [groupUnit(f, r, PACK_COPY.final, '', undefined, RED_COPY.noOne)];
  units.push({
    draw: (p, x, y, w) => {
      const pw = Math.min(40, w * 0.44);
      const ph = pw * 1.5;
      scanScreen({ words: voided, tone: 'red' })(p, phone(p, { x, y, w: pw, h: ph }), acc);
      const tx = x + pw + 5;
      const tw = w - pw - 5;
      let ty = y + ph * 0.3;
      p.text(PACK_COPY.say, tx, ty, eb);
      ty += p.pen.lineHeight(eb) + 0.5;
      ty += p.para(`“${GUEST_SENTENCES.red}”`, tx, ty, tw, quote) + 2;
      p.text(RED_COPY.thenWord, tx, ty, eb);
      ty += p.pen.lineHeight(eb) + 0.5;
      ty += p.para(RED_COPY.thenLine, tx, ty, tw, cap);
      return Math.max(ph, ty - y) + 3;
    },
  });
  const codes = CODED.flatMap((id) => {
    const text = id === 'p4' ? input.codes.notFound : input.codes.byPersona[id];
    return text ? [{ drawing: codeDrawing(text), label: personaLabel(id) }] : [];
  });
  if (!can.length) units.push(codeGrid(f, codes));
  fin.forEach((v, i) => {
    const u = tagUnit(f, v.words, v.ref, personaOf(v.ref, input));
    units.push(i === 0 && !can.length ? { ...u, col: true } : u);
  });
  if (can.length) {
    units.push({
      ...groupUnit(f, r, greenlit(PACK_COPY.managerCan), '', undefined, RED_COPY.pinInPerson),
      col: true,
    });
    const first = can[0];
    units.push({
      draw: (p, x, y, w) =>
        phoneRow(
          p,
          x,
          y,
          w,
          acc,
          [
            {
              screen: scanScreen(
                first ? { words: first.words, tone: 'red' } : undefined,
                GREENLIGHT.pin,
              ),
              head: RED_COPY.you,
              body: `Tap ${GREENLIGHT.pin}.`,
            },
            {
              screen: pinScreen(
                GREENLIGHT.pinTitle,
                fillWith(SCAN_TRAY_COPY.pin.approves, { action: 'Check in' }),
              ),
              head: RED_COPY.manager,
              body: RED_COPY.theirPin,
            },
          ],
          { maxW: 36, gap: 8 },
        ) + 2,
    });
    for (const v of can) units.push(tagUnit(f, v.words, v.ref, personaOf(v.ref, input)));
    units.push({
      draw: (p, x, y, w) =>
        barNote(p, { x, y: y + 2, w }, 'shield-check', RED_COPY.never, RED_COPY.comes, acc) + 4,
    });
  }
  columns(f, units);
  f.y += 2;
  if (can.length) codeStrip(f, codes);
  buddyFit(f, 'ready', RED_COPY.kind);
}
