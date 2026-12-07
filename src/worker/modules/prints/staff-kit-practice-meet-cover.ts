import { ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { COLORS } from './pdf-kit.ts';
import { fitLine, readableOn } from './staff-kit-furniture.ts';
import { BUDDY_MAX_WORDS, ruleColor, testChip } from './staff-kit-guide.ts';
import { logoTile } from './staff-kit-image.ts';
import type { KitPage } from './staff-kit-model.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { type ChipStyle, chip, chipSize } from './staff-kit-shapes.ts';
import { speech, stageFrame } from './staff-kit-stage.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Where each part of the pack sits, 1-based page numbers. */
export interface PackParts {
  meet: [number, number];
  rehearse: [number, number];
  real: [number, number] | null;
  wrong: [number, number] | null;
  /** The back page, once there is one; the cover lists it then. */
  curtain: number | null;
  /** First page of a role's practice, by role. */
  role: { desk?: number | undefined; manager?: number | undefined; lobby?: number | undefined };
  drill: number | null;
}

/** The pack's page reference, "p12". */
export const pageRef = (n: number): string => `${MEET_COPY.page}${n}`;

/** The guide's mark, drawn `s` mm square: an org arch, two ink curtains, an org X. */
function rehearsalMark(page: KitPage, x: number, y: number, s: number, accent: string): void {
  const k = s / 24;
  let i = 0;
  const scaleD = (d: string) =>
    d.replace(/\d+(\.\d+)?/g, (v) => {
      const out = Number(v) * k + (i % 2 === 0 ? x : y);
      i++;
      return out.toFixed(3);
    });
  const w = pt(1.5);
  i = 0;
  page.path(scaleD('M2.5 21.5L2.5 5.5Q2.5 2.5 5.5 2.5L18.5 2.5Q21.5 2.5 21.5 5.5L21.5 21.5'), {
    stroke: accent,
    w,
  });
  i = 0;
  page.path(scaleD('M9.5 2.5C9.5 8 8 11.5 2.5 12.5M14.5 2.5C14.5 8 16 11.5 21.5 12.5'), {
    stroke: COLORS.ink,
    w,
  });
  i = 0;
  page.path(scaleD('M10 15.5L14 19.5M14 15.5L10 19.5'), { stroke: accent, w });
}

/** The pills of the contents: a timed part has the org dot and border, a read part a hairline. */
export function partPill(accent: string, read: boolean): ChipStyle {
  const st = { ...typeStyle('eyebrow'), size: pt(8), lh: 1.2 };
  return read
    ? { st, stroke: COLORS.hair, w: pt(1), padX: pt(9) }
    : { st, stroke: accent, w: pt(1), dot: accent, padX: pt(9) };
}

/** The outlined role chips, as on the cover's For line and the run sheet's sign-off. */
export function roleChip(size: Flow['meta']['size']): ChipStyle {
  return {
    st: { ...typeStyle('caption', size), font: 'semibold', lh: 1.2 },
    w: pt(0.75),
    padX: pt(8),
    padY: pt(3.5),
  };
}

/** The roles this door uses, in order. */
export function rolesOf(input: PracticeInput): string[] {
  const facts = factsOf(input);
  return [
    ...(facts.scanner ? [ROLE_NAME.scanner] : []),
    ...(facts.desk ? [ROLE_NAME.desk] : []),
    ...(facts.manager ? [ROLE_NAME.manager] : []),
    ...(facts.lobby ? [MEET_COPY.lobby] : []),
  ];
}

/** The cover: whose door this is, the stage with the Buddy, who it is for and what is inside. Drawn last so the page numbers are known. */
export function coverPage(
  c: { page: Flow['page']; y: number },
  f: Flow,
  input: PracticeInput,
  parts: PackParts,
): void {
  const m = f.meta;
  const big = m.size === 'large';
  const accent = ruleColor(m);
  f.at(c, () => {
    const { x, w } = f.g;
    const page = f.page;
    let y = f.y;
    const logo = pt(30);
    logoTile(page, { x, y, w: logo, h: logo }, m, readableOn(m.accent), m.size);
    const org = { ...typeStyle('heading', m.size), size: pt(15), lh: 1.2 };
    const chipBox = testChip(page, x + w, y + logo / 2, PACK_COPY.testBand);
    const fit = fitLine(page.pen, m.orgName, chipBox.x - x - logo - pt(20), org, pt(10));
    page.text(fit.text, x + logo + pt(9), y + (logo - page.pen.lineHeight(fit.st)) / 2, fit.st);
    y += logo + pt(22);

    const min = (n: number) => `${n} ${MEET_COPY.min}`;
    const rows: { part: string; time: string | null; at: number }[] = [
      { part: MEET_COPY.part.meet, time: min(4), at: parts.meet[0] },
      { part: MEET_COPY.part.rehearse, time: min(10), at: parts.rehearse[0] },
      ...(parts.real ? [{ part: MEET_COPY.part.real, time: null, at: parts.real[0] }] : []),
      ...(parts.wrong ? [{ part: MEET_COPY.part.wrong, time: min(4), at: parts.wrong[0] }] : []),
      ...(parts.curtain ? [{ part: MEET_COPY.part.curtain, time: min(2), at: parts.curtain }] : []),
    ];
    // What sits under the stage is measured first; the stage takes the rest.
    const rowH = pt(big ? 32 : 28);
    const label = { ...typeStyle('eyebrow'), size: pt(8), lh: 1.2 };
    const rchip = roleChip(m.size);
    const forH = chipSize(page, 'X', rchip).h;
    const note = typeStyle('body', m.size, COLORS.muted);
    const lhL = page.pen.lineHeight(label);
    const under =
      pt(30) +
      forH +
      pt(16) +
      lhL +
      pt(6) +
      rows.length * rowH +
      pt(18) +
      page.pen.lineHeight(note);
    const bottom = f.g.page.h - 12.7 - pt(26);
    const stageH = Math.min((w * 330) / 540, bottom - under - y);
    stageFrame(page, { x, y, w, h: stageH }, accent);

    const lock = { ...typeStyle('eyebrow'), size: pt(10), lh: 1.2 };
    const display = typeStyle('display', m.size);
    const whenSt = { ...typeStyle('body', m.size, COLORS.muted), size: pt(big ? 12 : 11) };
    const when = [m.today, m.hoursToday].filter(Boolean).join(' · ');
    const title = page.pen.wrap(m.sessionName, w * 0.8, display, 2);
    const buddyW = Math.min(pt(90), stageH * 0.3 * (96 / 80));
    const buddyH = (buddyW * 80) / 96;
    let ty = y + stageH * 0.36;
    const lw = page.pen.measure(input.title, lock);
    const ms = pt(15);
    const lx = x + (w - lw - ms - pt(6)) / 2;
    rehearsalMark(page, lx, ty + (page.pen.lineHeight(lock) - ms) / 2, ms, accent);
    page.text(input.title, lx + ms + pt(6), ty, lock);
    ty += page.pen.lineHeight(lock) + pt(12);
    for (const l of title) {
      page.text(l, x, ty, display, 'center', w);
      ty += page.pen.lineHeight(display);
    }
    page.text(when, x, ty + pt(8), whenSt, 'center', w);

    // The Buddy stands on the stage line, its line to the right.
    const line = MEET_COPY.coachCover;
    if (line.split(/\s+/).length > BUDDY_MAX_WORDS) throw new Error(`Buddy line: "${line}"`);
    const floor = y + stageH;
    const bx = x + w / 2 - buddyW * 0.62;
    page.buddy({ x: bx, y: floor - buddyH + pt(2), w: buddyW, h: buddyH }, 'wave');
    const bub = { ...typeStyle('caption', m.size), font: 'semibold' as const };
    const bl = bx + buddyW + pt(10);
    speech(page, bl, floor - buddyH * 0.62, line, bub, 'left', x + w - bl - pt(14));

    y = floor + pt(30);
    page.text(MEET_COPY.forLabel, x, y + (forH - lhL) / 2, label);
    let cx = x + pt(27);
    for (const r of rolesOf(input)) cx += chip(page, r, cx, y, rchip).w + pt(6);
    y += forH + pt(16);

    page.text(MEET_COPY.inGuide, x, y, label);
    y += lhL + pt(6);
    const num = { ...typeStyle('code', m.size, accent), size: pt(big ? 13 : 12), lh: 1.2 };
    const name = { ...typeStyle('action', m.size), size: pt(big ? 14 : 12), lh: 1.2 };
    const ref = { ...typeStyle('code', m.size), size: pt(9.5), lh: 1.2 };
    const refW = pt(34);
    rows.forEach((r, i) => {
      const mid = y + rowH / 2;
      page.text(String(i + 1), x, mid - page.pen.lineHeight(num) / 2, num);
      page.text(r.part, x + pt(28), mid - page.pen.lineHeight(name) / 2, name);
      const s = partPill(accent, r.time === null);
      const text = r.time ?? MEET_COPY.read;
      const size = chipSize(page, text, s);
      chip(page, text, x + w - refW - size.w, mid - size.h / 2, s);
      page.text(
        pageRef(r.at),
        x + w - refW,
        mid - page.pen.lineHeight(ref) / 2,
        ref,
        'right',
        refW,
      );
      y += rowH;
      page.line(x, y, x + w, y, COLORS.hair, pt(0.75));
    });

    const nh = page.pen.lineHeight(note);
    page.icon('flask-conical', x, bottom - nh + (nh - pt(11)) / 2, pt(11), COLORS.muted);
    page.text(PACK_COPY.stays, x + pt(16), bottom - nh, note);
  });
}
