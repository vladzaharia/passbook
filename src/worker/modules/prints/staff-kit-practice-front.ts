import { BRIEFING_SCRIPT } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { BRIEFING_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { COLORS } from './pdf-kit.ts';
import { cover } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { BRIEFING_TIMES, PACK_COPY } from './staff-kit-practice-copy.ts';
import type { Flow, Section } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const KEYS = {
  tonight: PACK_COPY.tonight,
  rule: PACK_COPY.rule,
  watch: PACK_COPY.watch,
  yourCall: PACK_COPY.yourCall,
  newTonight: PACK_COPY.newTonight,
  signOffHead: PACK_COPY.signOffHead,
} as const;

/** Briefing · 5 min: the trainer's script with the timings, and the sign-off names. */
export function briefingPage(f: Flow, input: PracticeInput): void {
  f.start('Briefing · 5 min');
  const body = typeStyle('body', f.meta.size);
  const head = typeStyle('action', f.meta.size);
  const questions = (PRESET_BY_ID[input.preset]?.briefing ?? [])
    .slice(0, 3)
    .map((b) => BRIEFING_COPY[b]);
  const modules = input.door.modules.map((m) => MODULE_COPY[m].name);
  const blank = '________';
  const lines: Record<(typeof BRIEFING_TIMES)[number]['key'], string[]> = {
    tonight: [
      `${PACK_COPY.doorsOpen} ${blank}. ${PACK_COPY.managerOnDuty} ${blank}. ${PACK_COPY.deskIs} ${blank}.`,
    ],
    rule: [BRIEFING_SCRIPT.open, BRIEFING_SCRIPT.rule],
    watch: [PACK_COPY.watchLine],
    yourCall: [PACK_COPY.yourCallNote, ...questions.map((q) => `${q} ${PACK_COPY.answer}`)],
    newTonight: modules.length > 0 ? [modules.join(' · ')] : [BRIEFING_SCRIPT.practice],
    signOffHead: [BRIEFING_SCRIPT.close, PACK_COPY.signOff],
  };
  for (const t of BRIEFING_TIMES) {
    f.need(24);
    f.page.text(`${t.at}  ${KEYS[t.key]} (${t.secs} s)`, f.g.x, f.y, head);
    f.y += f.page.pen.lineHeight(head) + 1;
    for (const l of lines[t.key]) f.y += f.page.para(l, f.g.x + 5, f.y, f.g.w - 5, body, 3) + 1;
    f.y += 2;
  }
  const cap = typeStyle('caption', f.meta.size);
  const colW = (f.g.w - 8) / 2;
  for (let i = 0; i < 8; i++) {
    f.need(9);
    const x = f.g.x + (i % 2) * (colW + 8);
    tickBox(f.page, x, f.y, ruleColor(f.meta));
    f.page.line(x + 7, f.y + 5, x + colW, f.y + 5, COLORS.ink, pt(0.5));
    if (i === 0 || i === 1) f.page.text(PACK_COPY.nameLine, x + 7, f.y - 0.5, cap);
    if (i % 2 === 1) f.y += 9;
  }
}

/** The cover and the contents, drawn last so the page numbers are known. */
export function coverPage(
  c: { page: KitPage; y: number },
  f: Flow,
  input: PracticeInput,
  sections: readonly Section[],
): void {
  const page = c.page;
  const y = cover(page, f.g, { ...f.meta, eyebrow: input.title }, c.y);
  const body = typeStyle('body', f.meta.size);
  const head = typeStyle('heading', f.meta.size);
  let yy = y + 4;
  page.text(PACK_COPY.stays, f.g.x, yy, head);
  yy += page.pen.lineHeight(head) + 6;
  page.text(PACK_COPY.contents, f.g.x, yy, typeStyle('action', f.meta.size));
  yy += 8;
  let n = 2;
  for (const s of sections) {
    page.text(s.name, f.g.x, yy, body);
    page.text(String(n), f.g.x + f.g.w - 10, yy, body, 'right', 10);
    yy += page.pen.lineHeight(body) + 1.5;
    n += s.pages.length;
  }
}
