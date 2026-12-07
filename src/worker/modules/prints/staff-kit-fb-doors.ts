import { BRIEFING_SCRIPT } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { BRIEFING_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import { PRESET_BY_ID } from '../../../shared/staff-training/presets.ts';
import { RULE } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { codeChip, fillLine } from './staff-kit-draw-fb.ts';
import { buddyFit } from './staff-kit-fb-cols.ts';
import { TICK_W } from './staff-kit-fb-steps.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import type { KitPage } from './staff-kit-model.ts';
import { BRIEFING_TIMES, PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Words this page adds; the briefing lines come from the shared script. */
const DOORS_COPY = {
  title: 'Before doors',
  minutes: '5 min',
  secs: '{n} s',
  tonight: 'Fill in Tonight’s calls on the Door guide, out loud.',
  sayBack: 'One person says it back without the card.',
  point: 'Point at the shape, the word, the button.',
  newLine: 'New',
  trainer: 'Trainer',
  buddy: 'Five minutes. Then doors.',
} as const;

const SIGN_ROWS = 8;
const WATCH = ['P1', 'P1', 'P2'] as const;

type Key = (typeof BRIEFING_TIMES)[number]['key'];
type Visual = (p: KitPage, x: number, y: number, w: number) => number;

/** Before doors: the five-minute briefing as a timeline, each step with its own thing to fill or point at. */
export function doorsPage(f: Flow, input: PracticeInput): void {
  f.start(DOORS_COPY.title, true, MEET_COPY.part.real);
  chip(f, `${DOORS_COPY.minutes} · ${TABLE_COPY.read}`);
  const size = f.meta.size;
  const acc = ruleColor(f.meta);
  const body = typeStyle('body', size);
  const head = typeStyle('action', size);
  const cap = typeStyle('caption', size);
  const mono = { ...typeStyle('heading', size), font: 'mono' as const, color: acc };
  const questions = (PRESET_BY_ID[input.preset]?.briefing ?? [])
    .slice(0, 3)
    .map((b) => BRIEFING_COPY[b]);
  const modules = input.door.modules.map((m) => MODULE_COPY[m].name);
  const lines: Record<Key, string[]> = {
    tonight: [DOORS_COPY.tonight],
    rule: [BRIEFING_SCRIPT.open, BRIEFING_SCRIPT.rule, DOORS_COPY.sayBack],
    watch: [PACK_COPY.watchLine, DOORS_COPY.point],
    yourCall: [PACK_COPY.yourCallNote, PACK_COPY.answer],
    newTonight: [modules.length > 0 ? modules.join(' · ') : BRIEFING_SCRIPT.practice],
    signOffHead: [BRIEFING_SCRIPT.close, PACK_COPY.signOff],
  };
  const names: Record<Key, string> = {
    tonight: PACK_COPY.tonight,
    rule: PACK_COPY.rule,
    watch: PACK_COPY.watch,
    yourCall: PACK_COPY.yourCall,
    newTonight: PACK_COPY.newTonight,
    signOffHead: PACK_COPY.signOffHead,
  };
  const fills =
    (labels: readonly string[]): Visual =>
    (p, x, y, w) => {
      labels.forEach((l, i) => {
        fillLine(p, x, y + i * 7, w, l);
      });
      return labels.length * 7 - 2;
    };
  const visuals: Record<Key, Visual> = {
    tonight: fills([PACK_COPY.doorsOpen, PACK_COPY.managerOnDuty, PACK_COPY.deskIs]),
    rule: (p, x, y) => {
      RULE.forEach((r, i) => {
        verdictShape(p, r.shape, r.tone, x + i * 10, y, 7.5);
      });
      return 7.5;
    },
    watch: (p, x, y) => {
      let cx = x;
      for (const c of WATCH) cx += codeChip(p, c, cx, y, acc) + 3;
      return 4;
    },
    yourCall: (p, x, y, w) => {
      let h = 0;
      questions.forEach((q, i) => {
        const d = 6;
        p.rect(
          { x, y: y + h, w: d, h: d },
          { stroke: COLORS.ink, w: pt(1), r: d / 2, dash: [pt(2), pt(1.5)] },
        );
        p.text(String(i + 1), x, y + h + (d - p.pen.lineHeight(head)) / 2, head, 'center', d);
        const th = p.para(q, x + d + 2, y + h + (d - p.pen.lineHeight(cap)) / 2, w - d - 2, cap);
        h += Math.max(d, th) + 1.5;
      });
      return Math.max(0, h - 1.5);
    },
    newTonight: fills([DOORS_COPY.newLine, DOORS_COPY.newLine]),
    signOffHead: (p, x, y, w) => {
      const cw = (w - 5) / 2;
      for (let i = 0; i < SIGN_ROWS; i++) {
        const cx = x + (i % 2) * (cw + 5);
        const cy = y + Math.floor(i / 2) * 7;
        p.line(cx, cy + 4.5, cx + cw - 6, cy + 4.5, COLORS.ink, pt(0.75));
        tickBox(p, cx + cw - 3.6, cy + 1, acc);
      }
      return Math.ceil(SIGN_ROWS / 2) * 7 - 1.5;
    },
  };
  const tx = f.g.x + 18;
  const tW = 32;
  const lx = tx + tW + 2;
  const vW = f.g.w * 0.32;
  const vx = f.g.x + f.g.w - vW;
  const lW = vx - lx - 5;
  const scratch = f.blank();
  const inner = BRIEFING_TIMES.map((t) => {
    const text = lines[t.key].reduce((a, l) => a + f.page.pen.paraHeight(l, lW, body), 0);
    const nh = f.page.pen.paraHeight(names[t.key], tW, head) + f.page.pen.lineHeight(cap);
    return Math.max(text, nh, visuals[t.key](scratch, 0, 0, vW));
  });
  f.y += 2;
  f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, acc, pt(1.5));
  const trainerH = 14;
  const room = contentBottom(f.g) - f.y - trainerH - 30;
  const total = inner.reduce((a, b) => a + b + 8, 0);
  const pad = total < room ? Math.min(10, (room - total) / inner.length) : 0;
  BRIEFING_TIMES.forEach((t, i) => {
    const ih = inner[i] ?? 0;
    const h = ih + 8 + pad;
    f.need(h);
    const top = f.y;
    const mid = (hh: number) => top + (h - hh) / 2;
    f.page.text(t.at, f.g.x, mid(f.page.pen.lineHeight(mono)), mono);
    const nh = f.page.pen.paraHeight(names[t.key], tW, head);
    const ny = mid(nh + f.page.pen.lineHeight(cap));
    f.page.para(names[t.key], tx, ny, tW, head);
    f.page.text(DOORS_COPY.secs.replace('{n}', String(t.secs)), tx, ny + nh, {
      ...cap,
      color: COLORS.muted,
    });
    const textH = lines[t.key].reduce((a, l) => a + f.page.pen.paraHeight(l, lW, body), 0);
    let y = mid(textH);
    for (const l of lines[t.key]) y += f.page.para(l, lx, y, lW, body);
    const vh = visuals[t.key](scratch, 0, 0, vW);
    visuals[t.key](f.page, vx, mid(vh), vW);
    f.y = top + h;
    f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, COLORS.hair, pt(0.75));
  });
  trainer(f, trainerH);
}

/** The trainer's own tick above the Buddy, its label in the same right-hand column as the rounds' Trainer ticks. */
function trainer(f: Flow, h: number): void {
  const foot = contentBottom(f.g) - 22;
  const y = foot - h - 4;
  if (y < f.y + 4) return;
  const st = typeStyle('action', f.meta.size);
  const lx = f.g.x + f.g.w - TICK_W;
  const x = lx - 10;
  const w = Math.max(f.g.x + f.g.w, lx + f.page.pen.measure(DOORS_COPY.trainer, st) + 2) - x;
  f.page.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(1.25), r: 2 });
  tickBox(f.page, x + 3.5, y + (h - pt(10)) / 2, ruleColor(f.meta));
  f.page.text(DOORS_COPY.trainer, lx, y + (h - f.page.pen.lineHeight(st)) / 2, st);
  f.y = foot;
  buddyFit(f, 'ready', DOORS_COPY.buddy);
}
