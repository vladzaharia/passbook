import { passbookCredit } from '../../../shared/copy/passbook-credit.ts';
import type { BuddyPose } from '../../../shared/paper-buddy.ts';
import { creditWidth, PASSBOOK } from './pdf-draw-parts.ts';
import { COLORS } from './pdf-kit.ts';
import { fill, KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { fitLine, type KitMeta, readableOn } from './staff-kit-furniture.ts';
import { logoTile } from './staff-kit-image.ts';
import type { KitPage } from './staff-kit-model.ts';
import { type Grid, MARGIN, pt, strokeAccent, typeStyle, WHITE } from './staff-kit-tokens.ts';

/** The Rehearsal Guide's page furniture (guide-v2, 03-visual-system): head, rule, title, spike corners, tick, foot. */

/** The org colour for rules, ticks and spikes: the accent, darkened until it holds in mono. */
export const ruleColor = (m: Pick<KitMeta, 'accent'>): string => strokeAccent(m.accent);

/** The smallest size the head's org name shrinks to before it breaks at a word with an ellipsis. */
export const HEAD_NAME_MIN = pt(7);

/** The head: the org's logo tile and name at the left, the door and the hatched Test chip at the right, a 1.5 pt org rule. Returns the next y. */
export function guideHead(page: KitPage, g: Grid, m: KitMeta, chip: string): number {
  const s = pt(18);
  const y = g.y;
  logoTile(page, { x: g.x, y, w: s, h: s }, m, readableOn(m.accent));
  const full = { ...typeStyle('action', m.size), size: pt(9), lh: 1.2 };
  const fit = fitLine(page.pen, m.orgName, g.w / 2 - s - pt(6), full, HEAD_NAME_MIN);
  const nameY = y + (s - page.pen.lineHeight(fit.st)) / 2;
  page.text(fit.text, g.x + s + pt(6), nameY, fit.st);
  const { x, w: cw } = testChip(page, g.x + g.w, y + s / 2, chip);
  const door = { ...typeStyle('caption'), size: pt(9), lh: 1.2 };
  const dw = g.w / 2 - cw - pt(8);
  const label = page.pen.wrap(m.sessionName, dw, door, 1)[0] ?? '';
  page.text(label, x - pt(8) - dw, y + (s - page.pen.lineHeight(door)) / 2, door, 'right', dw);
  const ry = y + s + pt(6);
  page.rect({ x: g.x, y: ry, w: g.w, h: pt(1.5) }, { fill: ruleColor(m) });
  return ry + pt(1.5) + pt(12);
}

/** The hatched Test chip, right edge at `right`, centred on `midY`. Returns its box. */
export function testChip(
  page: KitPage,
  right: number,
  midY: number,
  chip: string,
): { x: number; y: number; w: number; h: number } {
  const ct = { ...typeStyle('eyebrow'), size: pt(7.5), lh: 1.2 };
  const w = page.pen.measure(chip, ct) + 2 * pt(6);
  const h = pt(15);
  const x = right - w;
  const by = midY - h / 2;
  page.poly(
    [
      [x, by],
      [x + w, by],
      [x + w, by + h],
      [x, by + h],
    ],
    { fill: WHITE, hatch: { color: '#c9ced8', gap: pt(4), w: pt(1) } },
  );
  const box = { x, y: by, w, h };
  page.rect(box, { stroke: COLORS.ink, w: pt(0.75), r: pt(3) });
  page.text(chip, x, by + (h - page.pen.lineHeight(ct)) / 2, ct, 'center', w);
  return box;
}

/** The title with its org-colour eyebrow above it. The title item is pushed first: the flow rewrites it as "Title · n/m". */
export function guideTitle(
  page: KitPage,
  g: Grid,
  m: KitMeta,
  y: number,
  title: string,
  eyebrow: string,
): number {
  const eye = { ...typeStyle('eyebrow'), color: ruleColor(m) };
  const st = typeStyle('title', m.size);
  page.text(title, g.x, y + page.pen.lineHeight(eye), st);
  page.text(eyebrow, g.x, y, eye);
  return y + page.pen.lineHeight(eye) + page.pen.lineHeight(st) + pt(12);
}

/** Four 1.5 pt L corners, 9 pt long, 3 pt outside a code's quiet zone. No plate: the code sits on the page. */
export function spikeCorners(
  page: KitPage,
  box: { x: number; y: number; w: number; h: number },
  color: string,
): void {
  const o = pt(3) + pt(0.75);
  const arm = pt(9);
  const w = pt(1.5);
  const { x, y } = box;
  for (const [cx, cy, dx, dy] of [
    [x - o, y - o, 1, 1],
    [x + box.w + o, y - o, -1, 1],
    [x - o, y + box.h + o, 1, -1],
    [x + box.w + o, y + box.h + o, -1, -1],
  ] as const) {
    page.line(cx - (dx * w) / 2, cy, cx + dx * arm, cy, color, w);
    page.line(cx, cy - (dy * w) / 2, cx, cy + dy * arm, color, w);
  }
}

/** Distance from a code's box to the outer edge of its spikes. */
export const SPIKE_OUT = pt(3) + pt(1.5);

/** A 10 pt trainer tick: a white square with a 1 pt org-colour border. */
export function tickBox(page: KitPage, x: number, y: number, color: string): void {
  page.rect({ x, y, w: pt(10), h: pt(10) }, { fill: WHITE, stroke: color, w: pt(1), r: pt(1.5) });
}

/** The foot: title, door, print time and edition at the left, "Powered by PassBook" in the centre, the page count at the right. */
export function guideFoot(
  page: KitPage,
  g: Grid,
  m: KitMeta,
  n: number,
  total: number,
  title: string,
): void {
  const st = typeStyle('footer');
  const lh = page.pen.lineHeight(st);
  const top = g.page.h - MARGIN - lh;
  page.line(g.x, top - pt(6), g.x + g.w, top - pt(6), COLORS.hair, pt(0.5));
  const count = fill(fill(KIT_PRINT_COPY.page, n), total, 'm');
  const credit = passbookCredit(m.mark);
  const mid = credit ? creditWidth(page.pen, credit, st.size, PASSBOOK) : 0;
  const ed = `${KIT_PRINT_COPY.edition} ${m.edition}`;
  const gap = pt(12);
  const countW = page.pen.measure(count, st);
  // The left text may run past the centre; the credit then sits centred in what is left.
  const room = g.w - countW - mid - gap * 2;
  const printed = `${KIT_PRINT_COPY.printed} ${m.printed} · ${ed}`;
  const left =
    [
      `${title} · ${m.sessionName} · ${printed}`,
      `${title} · ${m.sessionName} · ${ed}`,
      `${m.sessionName} · ${printed}`,
      printed,
    ].find((t) => page.pen.measure(t, st) <= room) ?? ed;
  page.text(left, g.x, top, st);
  page.text(count, g.x, top, st, 'right', g.w);
  const leftEnd = g.x + page.pen.measure(left, st) + gap;
  const centred = g.x + (g.w - mid) / 2;
  const start = Math.max(centred, leftEnd + (g.x + g.w - countW - gap - leftEnd - mid) / 2);
  page.credit(m.mark, start + mid, top + lh - pt(1.5), st.size, COLORS.ink);
}

/** The Buddy speaks eight words at most. */
export const BUDDY_MAX_WORDS = 8;

/**
 * The Buddy in `box` with a speech tag to its right: an outlined bubble, Caption 600 ink, with a
 * tail towards the Buddy. Throws on a line over eight words. Returns the bubble's box.
 */
export function buddySay(
  page: KitPage,
  m: Pick<KitMeta, 'size'>,
  box: { x: number; y: number; w: number; h: number },
  pose: BuddyPose,
  line: string,
  width: number,
): { x: number; y: number; w: number; h: number } {
  if (line.trim().split(/\s+/).length > BUDDY_MAX_WORDS)
    throw new Error(`The Buddy says at most ${BUDDY_MAX_WORDS} words: "${line}"`);
  page.buddy(box, pose);
  const st = { ...typeStyle('caption', m.size), font: 'semibold' as const };
  const pad = pt(6);
  const lh = page.pen.lineHeight(st);
  const lines = page.pen.wrap(line, width - 2 * pad, st);
  const h = lines.length * lh + 2 * pad;
  const bub = { x: box.x + box.w + pt(8), y: box.y + (box.h - h) / 2, w: width, h };
  page.rect(bub, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: pt(6) });
  const ty = bub.y + bub.h / 2;
  const t = pt(5);
  page.line(bub.x, ty - t + pt(0.5), bub.x, ty + t - pt(0.5), WHITE, pt(1.4));
  page.line(bub.x, ty - t, bub.x - t, ty, COLORS.ink, pt(1));
  page.line(bub.x - t, ty, bub.x, ty + t, COLORS.ink, pt(1));
  for (const [i, l] of lines.entries()) page.text(l, bub.x + pad, bub.y + pad + i * lh, st);
  return bub;
}
