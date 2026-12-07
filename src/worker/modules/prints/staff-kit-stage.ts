import { COLORS } from './pdf-kit.ts';
import type { KitPage } from './staff-kit-model.ts';
import { tint } from './staff-kit-shapes.ts';
import { pt, WHITE } from './staff-kit-tokens.ts';

/** The stage and the speech bubble, drawn for the cover and the run sheet. All sizes in mm. */

type Box = { x: number; y: number; w: number; h: number };
type TextStyle = Parameters<KitPage['text']>[3];

const n = (v: number): string => (Math.round(v * 1000) / 1000).toString();

/**
 * The proscenium: a rounded arch in the org colour, tinted curtains swagged into the top corners
 * with an inner fold, a floor line in ink and the org's X mark centre stage. Drawn to fill `b`; the
 * floor is its bottom edge.
 */
export function stageFrame(page: KitPage, b: Box, accent: string): void {
  const sx = b.w / 540;
  const sy = b.h / 330;
  const px = (v: number) => n(b.x + v * sx);
  const py = (v: number) => n(b.y + v * sy);
  const r = Math.min(56 * sx, 56 * sy);
  const rx = r / sx;
  const curtainL = `M${px(156.3)} ${py(0)}C${px(156.3)} ${py(52.1)} ${px(113.7)} ${py(95.5)} ${px(0)} ${py(109.4)}`;
  const curtainR = `M${px(383.7)} ${py(0)}C${px(383.7)} ${py(52.1)} ${px(426.3)} ${py(95.5)} ${px(540)} ${py(109.4)}`;
  const wash = tint(accent);
  page.path(`${curtainL}L${px(0)} ${py(rx)}A${n(r)} ${n(r)} 0 0 1 ${px(rx)} ${py(0)}Z`, {
    fill: wash,
  });
  page.path(`${curtainR}L${px(540)} ${py(rx)}A${n(r)} ${n(r)} 0 0 0 ${px(540 - rx)} ${py(0)}Z`, {
    fill: wash,
  });
  const fold = `M${px(71)} ${py(0)}C${px(71)} ${py(17.4)} ${px(48.3)} ${py(43.4)} ${px(0)} ${py(53.8)}M${px(469)} ${py(0)}C${px(469)} ${py(17.4)} ${px(491.7)} ${py(43.4)} ${px(540)} ${py(53.8)}`;
  page.path(`${curtainL}${curtainR}${fold}`, { stroke: accent, w: pt(1.25) });
  page.path(
    `M${px(0)} ${py(330)}V${py(rx)}A${n(r)} ${n(r)} 0 0 1 ${px(rx)} ${py(0)}H${px(540 - rx)}A${n(r)} ${n(r)} 0 0 1 ${px(540)} ${py(rx)}V${py(330)}`,
    { stroke: accent, w: pt(2.5) },
  );
  page.line(b.x - pt(2), b.y + b.h, b.x + b.w + pt(2), b.y + b.h, COLORS.ink, pt(1));
  page.path(
    `M${px(256)} ${py(321)}L${px(284)} ${py(328)}M${px(284)} ${py(321)}L${px(256)} ${py(328)}`,
    {
      stroke: accent,
      w: pt(2.5),
    },
  );
}

/** A speech bubble with its tail on the left or right edge, pointing out at the speaker. `x` is the bubble's left. Returns its box. */
export function speech(
  page: KitPage,
  x: number,
  midY: number,
  text: string,
  st: TextStyle,
  tail: 'left' | 'right',
  maxW = 1e9,
): Box {
  const pad = pt(8);
  const lines = page.pen.wrap(text, maxW - 2 * pad, st);
  const lh = page.pen.lineHeight(st);
  const w = Math.max(...lines.map((l) => page.pen.measure(l, st))) + 2 * pad;
  const h = lines.length * lh + 2 * pad;
  const b = { x, y: midY - h / 2, w, h };
  page.rect(b, { fill: WHITE, stroke: COLORS.ink, w: pt(1), r: pt(8) });
  const t = pt(5);
  const ex = tail === 'left' ? x : x + w;
  const dx = tail === 'left' ? -t : t;
  page.line(ex, midY - t + pt(0.5), ex, midY + t - pt(0.5), WHITE, pt(1.6));
  page.path(`M${n(ex)} ${n(midY - t)}L${n(ex + dx)} ${n(midY)}L${n(ex)} ${n(midY + t)}`, {
    stroke: COLORS.ink,
    w: pt(1),
  });
  lines.forEach((l, i) => {
    page.text(l, x + pad, b.y + pad + i * lh, st);
  });
  return b;
}
