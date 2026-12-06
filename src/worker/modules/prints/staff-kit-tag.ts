import type { KitSize } from '../../../shared/contracts/scan-practice.ts';
import { RULE_COPY } from '../../../shared/copy/scan-practice.ts';
import type { RuleRow, RuleTone } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import type { KitPage } from './staff-kit-model.ts';
import { pt, TAG_BORDER, typeStyle, VERDICT_COLORS, WHITE } from './staff-kit-tokens.ts';

/** Tag height: 30 pt, 36 pt at the large size. */
export const tagHeight = (size: KitSize): number => pt(size === 'large' ? 36 : 30);

const UNIT = 32;

function octagon(): [number, number][] {
  const a = 9.4;
  return [
    [a, 2],
    [UNIT - a, 2],
    [UNIT - 2, a],
    [UNIT - 2, UNIT - a],
    [UNIT - a, UNIT - 2],
    [a, UNIT - 2],
    [2, UNIT - a],
    [2, a],
  ];
}

/**
 * One verdict silhouette on a 32 unit grid scaled to `s` mm at (x, y): a solid green circle with a
 * check, a hatched triangle with an exclamation, a solid red octagon with a cross, a dashed grey
 * square with pause bars. Shape and texture carry the verdict when colour does not.
 */
const YELLOW_STRIPE = '#b45309';

export function verdictShape(
  page: KitPage,
  shape: RuleRow['shape'],
  tone: RuleTone,
  x: number,
  y: number,
  s: number,
) {
  const u = s / UNIT;
  const pnt = (p: [number, number]): [number, number] => [x + p[0] * u, y + p[1] * u];
  const L = (a: [number, number], b: [number, number], w: number, color: string = WHITE) => {
    const [p, q] = [pnt(a), pnt(b)];
    page.line(p[0], p[1], q[0], q[1], color, w * u);
  };
  const col = VERDICT_COLORS[tone];
  if (shape === 'circle') {
    const pts: [number, number][] = Array.from({ length: 32 }, (_, i) => {
      const t = (i / 32) * Math.PI * 2;
      return pnt([16 + 14 * Math.cos(t), 16 + 14 * Math.sin(t)]);
    });
    page.poly(pts, { fill: col });
    L([9, 16.5], [14, 21], 3);
    L([14, 21], [23, 11], 3);
  } else if (shape === 'triangle') {
    const pts = (
      [
        [16, 3],
        [30, 28],
        [2, 28],
      ] as [number, number][]
    ).map(pnt);
    // Solid amber with darker stripes, so it still reads as hatched in greyscale.
    page.poly(pts, {
      fill: col,
      hatch: { color: YELLOW_STRIPE, gap: 3.2 * u, w: 1.2 * u },
      stroke: col,
      w: 2 * u,
    });
    L([16, 11.5], [16, 19.5], 3.4, COLORS.ink);
    const [dx, dy] = pnt([14.3, 22]);
    page.rect({ x: dx, y: dy, w: 3.4 * u, h: 3.4 * u }, { fill: COLORS.ink, r: 1.7 * u });
  } else if (shape === 'octagon') {
    page.poly(octagon().map(pnt), { fill: col });
    L([11, 11], [21, 21], 3);
    L([21, 11], [11, 21], 3);
  } else {
    const [p] = [pnt([4, 4])];
    page.rect(
      { x: p[0], y: p[1], w: 24 * u, h: 24 * u },
      { fill: WHITE, stroke: col, w: 2 * u, r: 4 * u, dash: [4 * u, 3 * u] },
    );
    L([13, 11], [13, 21], 3, col);
    L([19, 11], [19, 21], 3, col);
  }
}

const PAD_Y = 4;

/** The tag's height: the standard one, taller when its line wraps; the words are never cut. */
export function tagFit(page: KitPage, tag: { sub: string }, w: number, size: KitSize): number {
  const base = tagHeight(size);
  const head = typeStyle('action', size);
  const sub = typeStyle('caption', size);
  const lines = page.pen.wrap(tag.sub, w - base - pt(12), sub).length;
  const need = page.pen.lineHeight(head) + lines * page.pen.lineHeight(sub) + 2 * PAD_Y;
  return Math.max(base, need);
}

/** A tag with any words: the body, the silhouette on the left, the head and the line beside it. Returns the tag height. It grows with a wrapping line unless `grow` is false (the door guide's fixed tag). */
export function tagBox(
  page: KitPage,
  tag: { shape: RuleRow['shape']; tone: RuleTone; head: string; sub: string },
  x: number,
  y: number,
  w: number,
  size: KitSize,
  grow = true,
): number {
  const band = tagHeight(size);
  const h = grow ? tagFit(page, tag, w, size) : band;
  const edge = TAG_BORDER[tag.tone];
  page.rect(
    { x, y, w, h },
    {
      fill: WHITE,
      stroke: edge,
      w: pt(1),
      r: pt(6),
      ...(tag.tone === 'grey' ? { dash: [pt(3), pt(2)] as [number, number] } : {}),
    },
  );
  page.line(x + band, y + pt(0.5), x + band, y + h - pt(0.5), edge, pt(1));
  const s = pt(size === 'large' ? 28 : 24);
  verdictShape(page, tag.shape, tag.tone, x + (band - s) / 2, y + (h - s) / 2, s);
  const head = typeStyle('action', size);
  const sub = typeStyle('caption', size);
  const tx = x + band + pt(8);
  const subLines = grow ? page.pen.wrap(tag.sub, w - band - pt(12), sub).length : 1;
  const block = page.pen.lineHeight(head) + subLines * page.pen.lineHeight(sub);
  const top = y + (h - block) / 2;
  page.text(tag.head, tx, top, head);
  page.para(
    tag.sub,
    tx,
    top + page.pen.lineHeight(head),
    w - band - pt(12),
    sub,
    grow ? undefined : 1,
  );
  return h;
}

/**
 * The verdict tag (§4): a bordered white body, the silhouette on the left, the head and the action
 * line beside it. Returns the height used, the unsure caption below the tag included.
 */
export function verdictTag(
  page: KitPage,
  rule: RuleRow,
  x: number,
  y: number,
  w: number,
  size: KitSize,
): number {
  const copy = RULE_COPY[rule.id];
  let used = tagBox(
    page,
    { shape: rule.shape, tone: rule.tone, head: copy.heading, sub: copy.action },
    x,
    y,
    w,
    size,
    false,
  );
  if (copy.unsure) {
    used += pt(2);
    used += page.para(copy.unsure, x + pt(2), y + used, w - pt(4), typeStyle('caption', size), 1);
  }
  return used;
}
