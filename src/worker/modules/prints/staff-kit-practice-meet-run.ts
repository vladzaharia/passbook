import { COACH_COPY, ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { type PackParts, pageRef, roleChip, rolesOf } from './staff-kit-practice-meet-cover.ts';
import { heading, words } from './staff-kit-practice-meet-ui.ts';
import { chipSize } from './staff-kit-shapes.ts';
import { speech } from './staff-kit-stage.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const span = (r: [number, number]): string =>
  r[0] === r[1] ? pageRef(r[0]) : `${pageRef(r[0])}–${r[1]}`;
const clock = (min: number): string => `${min}:00`;

/** The run sheet's cue: a big org-colour mono time at the title's right. */
export function titleCue(f: Flow, text: string): void {
  const st = { ...typeStyle('pin', f.meta.size, ruleColor(f.meta)), size: pt(24), lh: 1.1 };
  f.page.text(text, f.g.x, f.y - pt(12) - f.page.pen.lineHeight(st), st, 'right', f.g.w);
}

/** A horizontal timeline: segments sized by their minutes under a 2 pt org rule, each with its cue, name and pages. */
function timeline(f: Flow, segs: { at: number; len: number; name: string; refs: string }[]): void {
  const accent = ruleColor(f.meta);
  const cue = { ...typeStyle('code', f.meta.size, accent), size: pt(11), lh: 1.2 };
  const name = { ...typeStyle('body', f.meta.size), font: 'semibold' as const, lh: 1.2 };
  const refs = typeStyle('caption', f.meta.size);
  const total = segs.reduce((a, s) => a + s.len, 0);
  const pad = pt(6);
  const ws = segs.map((s) => (s.len / total) * f.g.w);
  const h =
    pt(8) +
    Math.max(
      ...segs.map(
        (s, i) =>
          f.page.pen.lineHeight(cue) +
          f.page.pen.wrap(s.name, (ws[i] ?? 0) - 2 * pad, name).length *
            f.page.pen.lineHeight(name) +
          f.page.pen.wrap(s.refs, (ws[i] ?? 0) - 2 * pad, refs).length *
            f.page.pen.lineHeight(refs),
      ),
    ) +
    pt(10);
  f.need(h + 4);
  const top = f.y;
  f.page.rect({ x: f.g.x, y: top, w: f.g.w, h: pt(2) }, { fill: accent });
  let x = f.g.x;
  segs.forEach((s, i) => {
    const w = ws[i] ?? 0;
    f.page.line(x, top, x, top + h, COLORS.ink, pt(1));
    let y = top + pt(8);
    f.page.text(clock(s.at), x + pad, y, cue);
    y += f.page.pen.lineHeight(cue);
    y += f.page.para(s.name, x + pad, y, w - 2 * pad, name);
    f.page.para(s.refs, x + pad, y, w - 2 * pad, refs);
    x += w;
  });
  f.y = top + h + 4;
}

const tickChipW = (f: Flow, text: string): number =>
  chipSize(f.page, text, roleChip(f.meta.size)).w + pt(14);

/** A role chip with a tick box inside its right end. Returns its width. */
function tickChip(f: Flow, text: string, x: number, y: number): number {
  const s = roleChip(f.meta.size);
  const box = pt(10);
  const { h } = chipSize(f.page, text, s);
  const w = tickChipW(f, text);
  f.page.rect({ x, y, w, h }, { stroke: COLORS.ink, w: pt(0.75), r: h / 2 });
  f.page.text(text, x + (s.padX ?? 0), y + (h - f.page.pen.lineHeight(s.st)) / 2, s.st);
  tickBox(f.page, x + w - (s.padX ?? 0) - box, y + (h - box) / 2, ruleColor(f.meta));
  return w;
}

/** The first page of the pack's own work: what to bring, the timeline and the sign-off. */
export function runSheet(f: Flow, input: PracticeInput, parts: PackParts): void {
  const facts = factsOf(input);
  const r = MEET_COPY.run;
  const role = parts.role;
  const roleRefs = [
    role.desk ? `${ROLE_NAME.desk} ${pageRef(role.desk)}` : '',
    role.manager ? `${ROLE_NAME.manager} ${pageRef(role.manager)}` : '',
    role.lobby ? `${MEET_COPY.lobby} ${pageRef(role.lobby)}` : '',
  ].filter(Boolean);
  const segs = [
    { len: 4, name: r.meet, refs: span(parts.meet) },
    { len: roleRefs.length ? 5 : 8, name: r.round, refs: pageRef(parts.rehearse[0]) },
    ...(roleRefs.length ? [{ len: 6, name: r.role, refs: roleRefs.join(' · ') }] : []),
    ...(parts.drill ? [{ len: 4, name: r.drill, refs: pageRef(parts.drill) }] : []),
    { len: 3, name: r.signOff, refs: '' },
  ];
  let at = 0;
  const timed = segs.map((s) => {
    const out = { ...s, at };
    at += s.len;
    return out;
  });
  titleCue(f, clock(at));

  heading(f, r.need);
  const body = typeStyle('body', f.meta.size);
  for (const n of [
    `${r.needScanner}. ${COACH_COPY.needsTestScanner}`,
    `${r.needGuide}. ${COACH_COPY.noPrintout}.`,
    r.needPocket,
    ...(facts.approval ? [r.needManager] : []),
  ]) {
    f.need(8);
    tickBox(f.page, f.g.x, f.y + pt(1.5), ruleColor(f.meta));
    f.y += f.page.para(n, f.g.x + pt(18), f.y, f.g.w - pt(18), body) + pt(7);
  }
  if (facts.required) words(f, COACH_COPY.practiceFirst, { semi: true });
  f.y += pt(10);
  heading(f, r.timeline);
  f.y += 1;
  timeline(f, timed);
  f.y += pt(14);

  // Sign-off: the heading with the Buddy's line at the right, then eight rows that fill the page.
  const roles = rolesOf(input);
  const bub = { ...typeStyle('caption', f.meta.size), font: 'semibold' as const };
  const bw = pt(46);
  const bh = (bw * 80) / 96;
  f.need(bh + 8 * 10);
  const top = f.y;
  f.page.buddy({ x: f.g.x + f.g.w - bw, y: top, w: bw, h: bh }, 'ready');
  const lw = f.page.pen.measure(MEET_COPY.coachRun, bub) + pt(16);
  speech(
    f.page,
    f.g.x + f.g.w - bw - pt(10) - lw,
    top + bh * 0.45,
    MEET_COPY.coachRun,
    bub,
    'right',
  );
  f.y = top + bh - f.page.pen.lineHeight(typeStyle('action', f.meta.size)) - 1;
  heading(f, r.signOff);
  const foot = typeStyle('caption', f.meta.size);
  const room = contentBottom(f.g) - f.y - f.page.pen.lineHeight(foot) - 3;
  const rowH = Math.max(9, Math.min(13, room / 8));
  const num = { ...typeStyle('code', f.meta.size, ruleColor(f.meta)), size: pt(11), lh: 1.2 };
  const chipsW = roles.reduce((a, t) => a + tickChipW(f, t) + pt(6), 0);
  for (let i = 0; i < 8; i++) {
    f.need(rowH);
    const mid = f.y + rowH / 2;
    f.page.text(String(i + 1), f.g.x, mid - f.page.pen.lineHeight(num) / 2, num);
    const lineEnd = f.g.x + f.g.w - chipsW - pt(10);
    f.page.line(f.g.x + pt(22), mid + pt(5), lineEnd, mid + pt(5), COLORS.ink, pt(0.75));
    const h = chipSize(f.page, 'X', roleChip(f.meta.size)).h;
    let cx = lineEnd + pt(16);
    for (const t of roles) cx += tickChip(f, t, cx, mid - h / 2) + pt(6);
    f.y += rowH;
    f.page.line(f.g.x, f.y, f.g.x + f.g.w, f.y, COLORS.hair, pt(0.75));
  }
  f.y += 2;
  words(f, `${r.signLine} ${r.signConsole}`, { role: 'caption' });
}
