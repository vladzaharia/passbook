import { BRIEFING_SCRIPT } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { BRIEFING_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { COLORS } from './pdf-kit.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { BRIEFING_TIMES, PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { buddyNote } from './staff-kit-practice-parts.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const BLANK = '________';
const SIGN_ROWS = 8;
const WORDS = { title: 'Before doors · 5 min' } as const;

/** Before doors: the five-minute briefing in order, with the timings and the sign-off names. */
export function doorsPage(f: Flow, input: PracticeInput): void {
  f.start(WORDS.title);
  const body = typeStyle('body', f.meta.size);
  const head = typeStyle('action', f.meta.size);
  const cap = typeStyle('caption', f.meta.size);
  const questions = (PRESET_BY_ID[input.preset]?.briefing ?? [])
    .slice(0, 3)
    .map((b) => `${BRIEFING_COPY[b]} ${PACK_COPY.answer}`);
  const modules = input.door.modules.map((m) => MODULE_COPY[m].name);
  const lines: Record<(typeof BRIEFING_TIMES)[number]['key'], string[]> = {
    tonight: [
      `${PACK_COPY.doorsOpen} ${BLANK}. ${PACK_COPY.managerOnDuty} ${BLANK}. ${PACK_COPY.deskIs} ${BLANK}.`,
    ],
    rule: [BRIEFING_SCRIPT.open, BRIEFING_SCRIPT.rule],
    watch: [PACK_COPY.watchLine],
    yourCall: [PACK_COPY.yourCallNote, ...questions],
    newTonight: [modules.length > 0 ? modules.join(' · ') : BRIEFING_SCRIPT.practice],
    signOffHead: [BRIEFING_SCRIPT.close, PACK_COPY.signOff],
  };
  const names = {
    tonight: PACK_COPY.tonight,
    rule: PACK_COPY.rule,
    watch: PACK_COPY.watch,
    yourCall: PACK_COPY.yourCall,
    newTonight: PACK_COPY.newTonight,
    signOffHead: PACK_COPY.signOffHead,
  } as const;
  for (const t of BRIEFING_TIMES) {
    f.need(22);
    f.page.rect({ x: f.g.x, y: f.y, w: 11, h: 5 }, { fill: ruleColor(f.meta), r: 1 });
    f.page.text(t.at, f.g.x, f.y + 0.7, { ...cap, color: COLORS.white }, 'center', 11);
    f.page.text(`${names[t.key]} (${t.secs} s)`, f.g.x + 14, f.y + 0.2, head);
    f.y += 6.5;
    for (const l of lines[t.key]) f.y += f.page.para(l, f.g.x + 14, f.y, f.g.w - 14, body, 4) + 1;
    f.y += 2;
  }
  const colW = (f.g.w - 8) / 2;
  f.need(Math.ceil(SIGN_ROWS / 2) * 9 + 4);
  for (let i = 0; i < SIGN_ROWS; i++) {
    const x = f.g.x + (i % 2) * (colW + 8);
    tickBox(f.page, x, f.y, ruleColor(f.meta));
    f.page.line(x + 7, f.y + 5, x + colW, f.y + 5, COLORS.ink, pt(0.5));
    if (i < 2) f.page.text(PACK_COPY.nameLine, x + 7, f.y - 0.5, cap);
    if (i % 2 === 1) f.y += 9;
  }
  buddyNote(f, 'ready', 'Five minutes. Then open the doors.');
}
