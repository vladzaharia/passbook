import { CHAPTER_COPY } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import { MODULE_STEPS } from '../../../shared/staff-training/rounds.ts';
import { COLORS } from './pdf-kit.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { codeChip } from './staff-kit-draw-fb.ts';
import { greenlit } from './staff-kit-fb-greenlight.ts';
import type { KeyCode } from './staff-kit-fb-steps.ts';
import { ruleColor } from './staff-kit-guide.ts';
import { fillExample, type TagWords } from './staff-kit-practice-copy.ts';
import {
  CODE_CLEAR,
  codeAreaMm,
  codeOuter,
  type Flow,
  putCode,
} from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import {
  personaCode,
  personaKey,
  personaName,
  stepsOf,
  stepWords,
  TEXT,
} from './staff-kit-practice-rounds.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';
import { tagBox, tagFit } from './staff-kit-tag.ts';
import { pt, typeStyle, type VERDICT_COLORS } from './staff-kit-tokens.ts';

const CHAPTERS = [
  { m: 'ins_outs', persona: 'p1' },
  { m: 'groups', persona: 'p5' },
  { m: 'offline', persona: 'p1' },
] as const satisfies readonly { m: keyof typeof CHAPTER_COPY; persona: PersonaId }[];

/** Modules that only read a card, with their icon: a small card when the door has them on. */
const READ_ONLY = [
  ['tags', 'radio'],
  ['badges', 'id-card'],
  ['counter', 'hash'],
  ['pickup', 'wallet-cards'],
] as const;

const MORE_COPY = { path: 'Practice', youSee: "You'll see" } as const;

interface Chapter {
  title: string;
  path: readonly [string, string];
  codes: KeyCode[];
  doText: string;
  tag?: TagWords & { tone: keyof typeof VERDICT_COLORS };
  seeText?: string;
}

interface ReadCard {
  icon: string;
  title: string;
  body: string;
}

/** The chapters the scanner round had no room for. */
function chapters(input: PracticeInput): Chapter[] {
  const inRound = new Set(stepsOf('scanner', input).map((s) => s.id));
  const template = input.templates[0]?.name ?? 'Pass';
  const scenario = PRESET_COPY[input.preset].scanner;
  const out: Chapter[] = [];
  for (const { m, persona } of CHAPTERS) {
    if (!input.door.modules.includes(m)) continue;
    const step = MODULE_STEPS[m];
    if (step && inRound.has(step.id)) continue;
    const codes: KeyCode[] = [];
    for (const p of step?.passes.length ? step.passes : [persona]) {
      const c = personaCode(input, p);
      if (c) codes.push({ drawing: c.drawing, key: personaKey(p), name: personaName(p) });
    }
    const copy = step ? TEXT[step.id] : undefined;
    const doText = copy
      ? fillExample(copy.instruction, { scenario, n: '3', action: 'Check in' })
      : (MODULE_COPY[m].guide?.body ?? '');
    const v = step?.verdict
      ? stepWords(step.id, step.verdict, template, PRESET_COPY[input.preset].opens)
      : null;
    out.push({
      title: CHAPTER_COPY[m],
      path: [MORE_COPY.path, CHAPTER_COPY[m]],
      codes,
      doText: greenlit(doText),
      ...(v && step?.verdict
        ? { tag: { ...v, head: greenlit(v.head), sub: greenlit(v.sub), tone: step.verdict.tone } }
        : m === 'offline'
          ? { seeText: KIT_PRINT_COPY.doorRows.offline.value[input.door.offline] }
          : {}),
    });
  }
  return out;
}

function readCards(input: PracticeInput): ReadCard[] {
  const out: ReadCard[] = [];
  for (const [m, icon] of READ_ONLY) {
    const guide = MODULE_COPY[m].guide;
    if (input.door.modules.includes(m) && guide)
      out.push({ icon, title: guide.title, body: guide.body });
  }
  return out;
}

const PAD = 3.5;
const GAP = 4;
const CHIP = 5.5;
const IC = 8;

/** Sizes and drawing of both card kinds, for one column width. */
function cards(f: Flow, w: number) {
  const p = f.page;
  const s = f.meta.size;
  const head = typeStyle('action', s);
  const path = { ...typeStyle('caption', s), color: COLORS.muted };
  const body = typeStyle('body', s);
  const muted = { ...body, color: COLORS.muted };
  const cap = typeStyle('caption', s);
  const iw = w - 2 * PAD;
  const area = Math.min(codeAreaMm(s, false), iw - 14);
  const outer = (k: KeyCode) => codeOuter(k.drawing, area).outer;
  const codeH = (c: Chapter) =>
    c.codes.reduce((a, k, i) => a + outer(k) + CHIP + (i ? CODE_CLEAR - CHIP : 0), 0);
  const seeH = (c: Chapter) =>
    c.tag ? tagFit(p, c.tag, iw, s) : c.seeText ? p.pen.paraHeight(c.seeText, iw, cap) : 0;
  const tx = PAD + IC + 3;
  const codeTop = (c: Chapter) =>
    PAD + p.pen.paraHeight(c.title, iw, head) + p.pen.lineHeight(path) + 3;
  return {
    area,
    codeTop,
    /** From the first code's top to the last code's symbol bottom. */
    codesH: (c: Chapter) => codeH(c) - CHIP,
    chapterH: (c: Chapter) =>
      2 * PAD +
      p.pen.paraHeight(c.title, iw, head) +
      p.pen.lineHeight(path) +
      5 +
      codeH(c) +
      p.pen.paraHeight(c.doText, iw, body) +
      (seeH(c) ? 6 + p.pen.lineHeight(cap) + seeH(c) : 0),
    readH: (r: ReadCard) =>
      Math.max(IC, p.pen.lineHeight(head) + p.pen.paraHeight(r.body, w - tx - PAD, muted)) +
      2 * PAD,
    chapter(c: Chapter, x: number, y: number, h: number) {
      p.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(1.25), r: 2.5 });
      const ix = x + PAD;
      let cy = y + PAD;
      cy += p.para(c.title, ix, cy, iw, head);
      // The type has no arrow glyph: the path's arrow is drawn.
      const [from, to] = c.path;
      const mid = cy + p.pen.lineHeight(path) / 2;
      const ax = ix + p.pen.measure(from, path) + 1.2;
      p.text(from, ix, cy, path);
      p.line(ax, mid, ax + 3, mid, COLORS.muted, pt(0.9));
      p.line(ax + 2, mid - 0.9, ax + 3, mid, COLORS.muted, pt(0.9));
      p.line(ax + 2, mid + 0.9, ax + 3, mid, COLORS.muted, pt(0.9));
      p.text(to, ax + 4.2, cy, path);
      cy += p.pen.lineHeight(path) + 3;
      c.codes.forEach((k, i) => {
        if (i) cy += CODE_CLEAR - CHIP;
        const o = outer(k);
        putCode(p, k.drawing, x + (w - o) / 2, cy, area, f.meta.accent);
        const kw = p.pen.measure(k.key, { ...typeStyle('eyebrow'), upper: false }) + 3;
        codeChip(p, k.key, x + (w - kw) / 2, cy + o + 1, ruleColor(f.meta));
        cy += o + CHIP;
      });
      cy += 2 + p.para(c.doText, ix, cy + 2, iw, body);
      if (!seeH(c)) return;
      cy += 2;
      p.line(ix, cy, ix + iw, cy, COLORS.hair, pt(0.75), [pt(2), pt(1.5)]);
      cy += 3;
      p.text(MORE_COPY.youSee, ix, cy, { ...cap, color: COLORS.muted });
      cy += p.pen.lineHeight(cap) + 1;
      if (c.tag) tagBox(p, c.tag, ix, cy, iw, s);
      else if (c.seeText) p.para(c.seeText, ix, cy, iw, cap);
    },
    read(r: ReadCard, x: number, y: number, h: number) {
      p.rect({ x, y, w, h }, { stroke: COLORS.hair, w: pt(1.25), r: 2.5 });
      p.rect({ x: x + PAD, y: y + PAD, w: IC, h: IC }, { stroke: COLORS.ink, w: pt(1), r: IC / 2 });
      p.icon(r.icon, x + PAD + 2, y + PAD + 2, IC - 4, ruleColor(f.meta));
      p.text(r.title, x + tx, y + PAD, head);
      p.para(r.body, x + tx, y + PAD + p.pen.lineHeight(head), w - tx - PAD, muted);
    },
  };
}

/** More practice: chapters the round had no room for as cards, then the read-only modules. Omitted when there are none. */
export function morePage(f: Flow, input: PracticeInput): void {
  const chs = chapters(input);
  const reads = readCards(input);
  if (chs.length === 0 && reads.length === 0) return;
  f.start(TABLE_COPY.more);
  chip(f, TABLE_COPY.read);
  // Three columns when their codes sit 1.5 in apart, else two.
  const three = (f.g.w - 2 * GAP) / 3;
  const n = three + GAP - cards(f, three).area >= CODE_CLEAR ? 3 : 2;
  const w = (f.g.w - (n - 1) * GAP) / n;
  const k = cards(f, w);
  const tops = Array.from({ length: n }, () => f.y);
  /** Where the last code in each column ends: the next one starts 1.5 in below it. */
  const codeEnd = tops.map(() => Number.NEGATIVE_INFINITY);
  const place = (h: number, code?: { top: number; h: number }): [number, number] => {
    const col = tops.indexOf(Math.min(...tops));
    let y = tops[col] ?? f.y;
    if (code) {
      y = Math.max(y, (codeEnd[col] ?? 0) + CODE_CLEAR - code.top);
      codeEnd[col] = y + code.h;
    }
    tops[col] = y + h + GAP;
    return [f.g.x + col * (w + GAP), y];
  };
  for (const c of chs) {
    const h = k.chapterH(c);
    const [x, y] = place(h, c.codes.length ? { top: k.codeTop(c), h: k.codesH(c) } : undefined);
    k.chapter(c, x, y, h);
  }
  for (const r of reads) {
    const h = k.readH(r);
    const [x, y] = place(h);
    k.read(r, x, y, h);
  }
  f.y = Math.max(...tops);
}
