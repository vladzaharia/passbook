// Measurements on a laid-out scene, for the Ledger proof tests: rules against text, ruled cells that stay empty.
import type { SceneLine, SceneRect, SceneText } from '../scene.ts';

type Item = { type: string; items?: Item[]; runs?: { text: string }[] };
export interface Rule {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  w: number;
}

export const flat = (items: readonly object[]): Item[] =>
  (items as Item[]).flatMap((i) => [i, ...(i.items ? flat(i.items) : [])]);
export const drawn = (i: Item): string => (i.runs ?? []).map((r) => r.text).join('');

/** Ink extent of a text item: cap top to descender, mm. */
export const inkBox = (t: SceneText) => ({
  top: t.baseline - 0.72 * t.size,
  bottom: t.baseline + 0.22 * t.size,
  l: t.x,
  r: t.x + t.width,
});

/** Every drawn rule: a line item, or a thin filled rect. */
export const rulesOf = (all: Item[]): Rule[] => [
  ...all
    .filter((i): i is SceneLine & Item => i.type === 'line')
    .map((l) => ({ x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2, w: l.width })),
  ...all
    .filter((i): i is SceneRect & Item => i.type === 'rect')
    .filter((r) => Math.min(r.w, r.h) <= 1.5 && Math.max(r.w, r.h) >= 6)
    .map((r) =>
      r.w >= r.h
        ? { x1: r.x, y1: r.y + r.h / 2, x2: r.x + r.w, y2: r.y + r.h / 2, w: r.h }
        : { x1: r.x + r.w / 2, y1: r.y, x2: r.x + r.w / 2, y2: r.y + r.h, w: r.w },
    ),
];

/** The smallest gap between a text's ink and a rule running beside it; negative when the rule crosses it. */
export const clearances = (all: Item[]) => {
  const text = all.filter((t): t is SceneText & Item => t.type === 'text');
  const rules = rulesOf(all);
  const out: { text: string; gap: number }[] = [];
  for (const t of text) {
    const b = inkBox(t);
    let gap = Number.POSITIVE_INFINITY;
    for (const r of rules) {
      const horizontal = r.y1 === r.y2;
      if (horizontal) {
        if (r.x2 <= b.l || r.x1 >= b.r) continue;
        const hh = r.w / 2;
        const g = r.y1 - hh >= b.bottom ? r.y1 - hh - b.bottom : b.top - (r.y1 + hh);
        gap = Math.min(gap, r.y1 + hh > b.top && r.y1 - hh < b.bottom ? -1 : g);
      } else {
        if (r.y2 <= b.top || r.y1 >= b.bottom) continue;
        const hw = r.w / 2;
        const g = r.x1 - hw >= b.r ? r.x1 - hw - b.r : b.l - (r.x1 + hw);
        gap = Math.min(gap, r.x1 + hw > b.l && r.x1 - hw < b.r ? -1 : g);
      }
    }
    if (Number.isFinite(gap)) out.push({ text: drawn(t), gap });
  }
  return out;
};

/** Ruled cells (between neighbouring rules of a drawn table) that hold no text. */
export const emptyCells = (all: Item[]) => {
  const text = all.filter((t): t is SceneText & Item => t.type === 'text');
  const rules = rulesOf(all).filter((r) => r.w <= 0.3);
  const hs = rules.filter((r) => r.y1 === r.y2 && r.x2 - r.x1 > 12);
  const vs = rules.filter((r) => r.x1 === r.x2);
  const empty: string[] = [];
  const ys = [...new Set(hs.map((h) => Math.round(h.y1 * 100) / 100))].sort((a, b) => a - b);
  for (let i = 0; i + 1 < ys.length; i++) {
    const [ya, yb] = [ys[i] as number, ys[i + 1] as number];
    if (yb - ya > 25 || yb - ya < 4) continue;
    const band = hs.filter((h) => Math.abs(h.y1 - ya) < 0.01 || Math.abs(h.y1 - yb) < 0.01);
    const xl = Math.max(
      ...[ya, yb].map((y) =>
        Math.min(...band.filter((h) => Math.abs(h.y1 - y) < 0.01).map((h) => h.x1)),
      ),
    );
    const xr = Math.min(
      ...[ya, yb].map((y) =>
        Math.max(...band.filter((h) => Math.abs(h.y1 - y) < 0.01).map((h) => h.x2)),
      ),
    );
    if (!(xr > xl)) continue;
    const cuts = vs
      .filter((v) => v.y1 <= ya + 0.3 && v.y2 >= yb - 0.3 && v.x1 > xl - 0.3 && v.x1 < xr + 0.3)
      .map((v) => v.x1)
      .sort((a, b) => a - b);
    const edges = [xl, ...cuts.filter((x) => x > xl + 0.3 && x < xr - 0.3), xr];
    for (let k = 0; k + 1 < edges.length; k++) {
      const [xa, xb] = [edges[k] as number, edges[k + 1] as number];
      const has = text.some(
        (t) => t.x >= xa - 0.1 && t.x < xb && t.baseline > ya && t.baseline < yb,
      );
      if (!has)
        empty.push(
          `${xa.toFixed(1)},${ya.toFixed(1)} ${(xb - xa).toFixed(1)}x${(yb - ya).toFixed(1)}`,
        );
    }
  }
  return empty;
};

/** Where the lowest drawn text ends, as a share (0 to 1) down the perforation, which runs the printable height. */
export const lowestShare = (all: Item[]): number => {
  const perf = all.find((i) => i.type === 'line' && (i as unknown as { dash?: number[] }).dash) as
    | (Item & SceneLine)
    | undefined;
  const text = all.filter((t): t is SceneText & Item => t.type === 'text');
  const bottom = Math.max(...text.map((t) => inkBox(t).bottom));
  const [top, end] = [
    Math.min(perf?.y1 ?? 0, perf?.y2 ?? 0),
    Math.max(perf?.y1 ?? 1, perf?.y2 ?? 1),
  ];
  return (bottom - top) / (end - top);
};
