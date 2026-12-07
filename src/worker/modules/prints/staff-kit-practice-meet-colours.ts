import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { OPERATOR_COPY } from '../../../shared/copy/scan-operator.ts';
import { BUTTON_COPY, RULE_COPY, RULE_READ_LINE } from '../../../shared/copy/scan-practice.ts';
import { PERSONAS } from '../../../shared/staff-training/personas.ts';
import { RULE, type RuleRow } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { redDoLine } from './staff-kit-practice-do.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { coach, ex } from './staff-kit-practice-meet-ui.ts';
import { TABLE_COPY, chip as titlePill } from './staff-kit-practice-table.ts';
import { type SayVerdict, sayVerdicts } from './staff-kit-practice-verdicts.ts';
import { type ChipStyle, chip, chipSize } from './staff-kit-shapes.ts';
import { verdictShape } from './staff-kit-tag.ts';
import { pt, TAG_BORDER, typeStyle, VERDICT_COLORS } from './staff-kit-tokens.ts';
import { PRINT_WAIVABLE } from './staff-kit-waivable.ts';

type Cell = { rule: RuleRow; action: string; chips: string[] };
const waivable = (v: SayVerdict): boolean => 'reason' in v.ref && PRINT_WAIVABLE.has(v.ref.reason);

/** One verdict cell: the big shape at left, then heading, action, the unsure line and its verdict chips. Returns its height; draws only when `draw`. */
function cell(f: Flow, c: Cell, x: number, y: number, w: number, h: number | null): number {
  const k = f.meta.size === 'large' ? 1.12 : 1;
  const pad = pt(14);
  const s = pt(40 * k);
  const tx = x + pad + s + pt(14);
  const tw = x + w - pad - tx;
  const head = { ...typeStyle('heading', f.meta.size), size: pt(16 * k), lh: 1.2 };
  const act = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, size: pt(11.5 * k) };
  const unsure = typeStyle('body', f.meta.size, COLORS.muted);
  const cs: ChipStyle = {
    st: { ...typeStyle('caption', f.meta.size), font: 'semibold', lh: 1.2 },
    stroke: TAG_BORDER[c.rule.tone],
    r: pt(4),
    padX: pt(6),
    padY: pt(2.5),
  };
  const draw = h !== null;
  if (draw) {
    const grey = c.rule.tone === 'grey';
    f.page.rect(
      { x, y, w, h },
      {
        stroke: TAG_BORDER[c.rule.tone],
        w: pt(1),
        r: pt(10),
        ...(grey ? { dash: [pt(3), pt(2.5)] as [number, number] } : {}),
      },
    );
    verdictShape(f.page, c.rule.shape, c.rule.tone, x + pad, y + pad, s);
  }
  let cy = y + pad - pt(1);
  const put = (t: string, st: Parameters<typeof f.page.para>[4]): void => {
    if (draw) f.page.para(t, tx, cy, tw, st);
    cy += f.page.pen.paraHeight(t, tw, st);
  };
  put(RULE_COPY[c.rule.id].heading, head);
  cy += pt(2);
  put(c.action, act);
  const u = RULE_COPY[c.rule.id].unsure;
  if (u) put(u, unsure);
  cy += pt(4);
  let cx = tx;
  const ch = chipSize(f.page, 'X', cs).h;
  for (const t of c.chips) {
    const cw = chipSize(f.page, t, cs).w;
    if (cx > tx && cx + cw > tx + tw) {
      cx = tx;
      cy += ch + pt(4);
    }
    if (draw) chip(f.page, t, cx, cy, cs);
    cx += cw + pt(4);
  }
  if (c.chips.length) cy += ch;
  return Math.max(cy - y + pad, s + 2 * pad);
}

/** The read order: numbered steps between hairlines, each with the thing it names. */
function readOrder(f: Flow, red: string): void {
  const accent = ruleColor(f.meta);
  const h = pt(34);
  const num = { ...typeStyle('code', f.meta.size, accent), size: pt(13), lh: 1.2 };
  const say = { ...typeStyle('body', f.meta.size), font: 'semibold' as const };
  const word: ChipStyle = {
    st: { ...say, size: pt(10), color: VERDICT_COLORS.red, lh: 1.2 },
    stroke: VERDICT_COLORS.red,
    r: pt(4),
    padX: pt(6),
    padY: pt(2),
  };
  f.need(h + 4);
  const top = f.y + 2;
  const mid = top + h / 2;
  f.page.line(f.g.x, top, f.g.x + f.g.w, top, COLORS.hair, pt(0.75));
  f.page.line(f.g.x, top + h, f.g.x + f.g.w, top + h, COLORS.hair, pt(0.75));
  const parts = MEET_COPY.colours.order.split(/(?<=\.)\s+/);
  let x = f.g.x;
  parts.forEach((t, i) => {
    f.page.text(String(i + 1), x, mid - f.page.pen.lineHeight(num) / 2, num);
    x += f.page.pen.measure(String(i + 1), num) + pt(8);
    if (i === 0) {
      const s = pt(14);
      verdictShape(f.page, 'octagon', 'red', x, mid - s / 2, s);
      x += s + pt(8);
    } else if (i === 1) {
      const cs = chipSize(f.page, red, word);
      chip(f.page, red, x, mid - cs.h / 2, word);
      x += cs.w + pt(8);
    } else {
      f.page.rect(
        { x, y: mid - pt(6), w: pt(22), h: pt(12) },
        { fill: VERDICT_COLORS.red, r: pt(2) },
      );
      x += pt(30);
    }
    f.page.text(t, x, mid - f.page.pen.lineHeight(say) / 2, say);
    x += f.page.pen.measure(t, say) + pt(26);
  });
  f.y = top + h + pt(16);
}

/** C. The four colours: the rule in four cells, the read order, the buttons and what is final. */
export function coloursPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const template = input.templates[0]?.name ?? 'Pass';
  const say = (tone: 'yellow' | 'red' | 'grey') =>
    sayVerdicts(tone, input.door.modules, template, input.door.offline);
  const red = say('red');
  const heads = (l: SayVerdict[]) => l.slice(0, 3).map((v) => v.words.head);
  const cells: Cell[] = RULE.map((rule) => {
    if (rule.tone === 'green')
      return { rule, action: RULE_COPY.in.action, chips: [SCAN_COPY.verdict.checkedIn] };
    const list = say(rule.tone);
    const action = rule.tone === 'red' ? redDoLine(red.some(waivable)) : RULE_COPY[rule.id].action;
    return {
      rule,
      action,
      chips: heads(rule.tone === 'red' ? list.filter((v) => !waivable(v)) : list),
    };
  });

  f.start(MEET_COPY.colours.title, true, MEET_COPY.part.meet);
  titlePill(f, `${MEET_COPY.rehearsal} · 1 ${TABLE_COPY.minutes}`);
  const lead = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, size: pt(12) };
  f.y += f.page.para(RULE_READ_LINE, f.g.x, f.y, f.g.w, lead) + pt(10);
  const gap = pt(12);
  const w = (f.g.w - gap) / 2;
  for (let r = 0; r < 2; r++) {
    const pair = [cells[r * 2], cells[r * 2 + 1]].filter((c): c is Cell => !!c);
    const h = Math.max(...pair.map((c) => cell(f, c, 0, 0, w, null)), pt(118));
    f.need(h + gap);
    pair.forEach((c, i) => {
      cell(f, c, f.g.x + i * (w + gap), f.y, w, h);
    });
    f.y += h + gap;
  }
  readOrder(f, red[0]?.words.head ?? SCAN_COPY.actions.done);

  // Buttons at left, what is final at right.
  const head = typeStyle('action', f.meta.size);
  const body = typeStyle('body', f.meta.size);
  const bs: ChipStyle = {
    st: { ...typeStyle('caption', f.meta.size), font: 'semibold', lh: 1.2 },
    r: pt(5),
    padX: pt(7),
    padY: pt(3),
  };
  const rows: [string, string, Partial<ChipStyle>][] = [
    [SCAN_COPY.actions.letIn, BUTTON_COPY.let_in, {}],
    [SCAN_COPY.actions.done, BUTTON_COPY.done, {}],
    [SCAN_COPY.actions.undo, ex(BUTTON_COPY.undo, { n: '3' }), { icon: 'undo-2' }],
    ...(facts.approval
      ? ([
          [MEET_COPY.greenlight.remote, BUTTON_COPY.ask_manager, {}],
          [
            MEET_COPY.greenlight.pin,
            ex(MEET_COPY.greenlight.from, { name: PERSONAS.sam.name ?? '' }),
            { icon: 'shield-check' },
          ],
        ] as [string, string, Partial<ChipStyle>][])
      : []),
    ...(facts.desk
      ? ([[OPERATOR_COPY.problems.seen, BUTTON_COPY.seen, {}]] as [
          string,
          string,
          Partial<ChipStyle>,
        ][])
      : []),
  ];
  const rowH = pt(26);
  const boxW = f.g.w * 0.32;
  f.need(f.page.pen.lineHeight(head) + pt(8) + rows.length * rowH);
  const top = f.y;
  f.page.text(MEET_COPY.colours.buttons, f.g.x, f.y, head);
  f.y += f.page.pen.lineHeight(head) + pt(8);
  const chipW =
    Math.max(...rows.map(([c, , o]) => chipSize(f.page, c, { ...bs, ...o }).w)) + pt(16);
  const lineW = f.g.w - boxW - pt(16) - chipW;
  for (const [c, line, o] of rows) {
    const s = { ...bs, ...o };
    const ch = chipSize(f.page, c, s).h;
    chip(f.page, c, f.g.x, f.y + (rowH - ch) / 2 - pt(3), s);
    const lh = f.page.pen.paraHeight(line, lineW, body);
    f.page.para(line, f.g.x + chipW, f.y + (rowH - lh) / 2 - pt(3), lineW, body);
    f.y += rowH;
  }
  finalBox(f, f.g.x + f.g.w - boxW, top + f.page.pen.lineHeight(head) + pt(8), boxW, red);
  f.y += pt(6);
  coach(f, 'happy', MEET_COPY.coachColours);
}

/** What red means: final, and which reds a manager can still let in. */
function finalBox(f: Flow, x: number, y: number, w: number, red: SayVerdict[]): void {
  const pad = pt(12);
  const s = pt(10);
  const tw = w - 2 * pad - s - pt(6);
  const head = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, size: pt(11.5) };
  const rest = typeStyle('body', f.meta.size, COLORS.muted);
  const can = red.filter(waivable).map((v) => v.words.head);
  const tail = can.length ? `${PACK_COPY.managerCan}: ${can.join(' · ')}` : '';
  const h =
    2 * pad +
    f.page.pen.paraHeight(MEET_COPY.colours.final, tw, head) +
    (tail ? pt(4) + f.page.pen.paraHeight(tail, tw, rest) : 0);
  f.page.rect({ x, y, w, h }, { stroke: VERDICT_COLORS.red, w: pt(1), r: pt(8) });
  verdictShape(f.page, 'octagon', 'red', x + pad, y + pad + pt(2), s);
  const tx = x + pad + s + pt(6);
  let cy = y + pad;
  cy += f.page.para(MEET_COPY.colours.final, tx, cy, tw, head) + pt(4);
  if (tail) f.page.para(tail, tx, cy, tw, rest);
}
