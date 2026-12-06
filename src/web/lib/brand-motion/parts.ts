// Reading a mark (its strokes, fills and accents, in root user units) and writing a stroke's dashes
// from the fractions of it that show. Marks opt in with attributes, never hand-tuned code:
//   data-origin="x,y x,y"  on the svg or one element: strokes grow from the nearest point
//   data-accent            on an element or group: arrives last, leaves first
import { clamp, setStyle } from './core.ts';

type Mat = readonly [number, number, number, number, number, number];
type Pt = [number, number];
const ID: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, n: Mat): Mat => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];
const inv = (m: Mat): Mat => {
  const det = m[0] * m[3] - m[1] * m[2] || 1;
  return [
    m[3] / det,
    -m[1] / det,
    -m[2] / det,
    m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det,
    (m[1] * m[4] - m[0] * m[5]) / det,
  ];
};
const apply = (m: Mat, x: number, y: number): Pt => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

type Geom = SVGElement & {
  getScreenCTM?: () => DOMMatrix | null;
  getBBox?: () => { x: number; y: number; width: number; height: number };
  getTotalLength?: () => number;
  getPointAtLength?: (l: number) => { x: number; y: number };
};
const ctm = (el: Element): Mat | null => {
  const m = (el as Geom).getScreenCTM?.();
  return m ? [m.a, m.b, m.c, m.d, m.e, m.f] : null;
};
/** From an element's user units to the root svg's. */
const toRoot = (svg: Element, el: Element): Mat => {
  const a = ctm(svg);
  const b = ctm(el);
  return a && b ? mul(inv(a), b) : ID;
};

const INHERITED = /^(fill|stroke|visibility)/;
/** A computed value, with the inline style and the attributes as a fallback where none is computed. */
function css(el: Element, prop: string): string {
  const v = getComputedStyle(el).getPropertyValue(prop).trim();
  if (v) return v;
  for (let n: Element | null = el; n; n = INHERITED.test(prop) ? n.parentElement : null) {
    const own = (n as SVGElement).style?.getPropertyValue(prop) || n.getAttribute(prop);
    if (own) return own.trim();
  }
  return '';
}

export const pts = (s: string | null | undefined): Pt[] =>
  (s ?? '')
    .trim()
    .split(/[\s;]+/)
    .filter(Boolean)
    .map((p) => {
      const [x = 0, y = 0] = p.split(',').map(Number);
      return [x, y];
    });

export interface Part {
  el: SVGElement;
  kind: 'line' | 'fill' | 'fade';
  fill: boolean;
  accent: boolean;
  /** Whether a CSS transform already sits on it (a pose then composes `scale`). */
  transformed: boolean;
  /** Centre in root units; distance to the nearest origin, and that as 0 (at an origin) to 1. */
  c: Pt;
  d: number | null;
  k: number;
  /** Strokes: dash length unit, start fractions, closed, and the resting dash [offset, length]. */
  U: number;
  s: number[];
  closed: boolean;
  iv: [number, number] | null;
}

const GEOM = 'path,rect,circle,ellipse,line,polyline,polygon,text';
const SKIP = 'defs,mask,clipPath,pattern,marker,symbol,linearGradient,radialGradient,[data-temp]';

/** The parts of a mark, nearest an origin first in `k`. */
export function parts(svg: SVGSVGElement): Part[] {
  const vb = (svg.getAttribute('viewBox') ?? '0 0 24 24').split(/[\s,]+/).map(Number);
  const [vx = 0, vy = 0, vw = 24, vh = 24] = vb;
  const diag = Math.hypot(vw, vh) || 24;
  const org = pts(svg.getAttribute('data-origin'));
  const ps = [...svg.querySelectorAll<SVGElement>(GEOM)]
    .filter((el) => !el.closest(SKIP))
    .map((el) => read(svg, el, org, diag))
    .filter((p): p is Part => p !== null);
  const g0: Pt = org[0] ?? [vx + vw / 2, vy + vh / 2];
  const from = org.length ? org : [g0];
  for (const p of ps)
    if (p.d == null) p.d = Math.min(...from.map((q) => Math.hypot(q[0] - p.c[0], q[1] - p.c[1])));
  // a lone element at its origin starts at once
  const maxD = Math.max(diag * 0.4, ...ps.map((p) => p.d ?? 0));
  for (const p of ps) p.k = (p.d ?? 0) / maxD;
  return ps;
}

function read(svg: SVGSVGElement, el: SVGElement, org: Pt[], diag: number): Part | null {
  const g = el as Geom;
  if (css(el, 'display') === 'none' || css(el, 'visibility') === 'hidden') return null;
  if (Number(css(el, 'opacity') || 1) === 0) return null;
  const w = css(el, 'stroke-width');
  const sw = w === '' ? 1 : Number.parseFloat(w) || 0;
  const tag = el.tagName.toLowerCase();
  const paint = (prop: 'stroke' | 'fill', dflt: string) => {
    const v = css(el, prop) || dflt;
    return v !== 'none' && Number(css(el, `${prop}-opacity`) || 1) > 0;
  };
  const stroke = paint('stroke', 'none') && sw > 0 && tag !== 'text';
  const fill = paint('fill', 'black') && tag !== 'line';
  const m = toRoot(svg, el);
  const b = g.getBBox?.() ?? { x: 0, y: 0, width: 0, height: 0 };
  const p: Part = {
    el,
    kind: 'fill',
    fill,
    accent: !!el.closest('[data-accent]'),
    transformed: !['', 'none'].includes(css(el, 'transform')),
    c: apply(m, b.x + b.width / 2, b.y + b.height / 2),
    d: null,
    k: 0,
    U: 0,
    s: [0],
    closed: false,
    iv: null,
  };
  if (!stroke) return fill ? p : null;
  const L = g.getTotalLength?.() ?? 0;
  if (!(L > 0) || !g.getPointAtLength) return p;
  const pl = Number.parseFloat(el.getAttribute('pathLength') ?? '');
  const sc = ctm(el);
  // Chrome measures non-scaling dashes in screen px, after pathLength normalisation
  const ns = css(el, 'vector-effect') === 'non-scaling-stroke' && sc;
  p.U = (pl > 0 ? pl : L) * (ns ? Math.sqrt(Math.abs(sc[0] * sc[3] - sc[1] * sc[2])) : 1);
  const n = 48;
  const at = (f: number): Pt => {
    const q = g.getPointAtLength?.(L * f) ?? { x: 0, y: 0 };
    return apply(m, q.x, q.y);
  };
  const smp = Array.from({ length: n + 1 }, (_, i) => at(i / n));
  const [first = [0, 0], last = [0, 0]] = [smp[0], smp[n]];
  p.closed =
    /^(rect|circle|ellipse|polygon)$/.test(tag) ||
    Math.hypot(first[0] - last[0], first[1] - last[1]) < diag * 0.02;
  const da = css(el, 'stroke-dasharray');
  const v = da && da !== 'none' ? da.split(/[\s,]+/).map(Number.parseFloat) : [];
  const [d0 = 0, d1 = d0] = v.filter((x) => !Number.isNaN(x));
  // a repeating dash: fade it
  if (v.length > 2 || (v.length && d0 + d1 < p.U * 0.98)) return { ...p, kind: 'fade' };
  const off = Number.parseFloat(css(el, 'stroke-dashoffset')) || 0;
  p.iv = v.length ? [(((-off / p.U) % 1) + 1) % 1, d0 / p.U] : null;
  p.kind = 'line';
  const own = pts(el.getAttribute('data-origin'));
  const os = own.length ? own : org;
  if (!os.length) return p;
  // nearest point on the stroke to each origin; every origin about as near as the nearest grows too
  const hits = os.map((q) => {
    let bi = 0;
    let bd = Number.POSITIVE_INFINITY;
    smp.forEach((s, i) => {
      const d = Math.hypot(s[0] - q[0], s[1] - q[1]);
      if (d < bd) [bd, bi] = [d, i];
    });
    let bf = bi / n;
    for (let j = -8; j <= 8; j++) {
      const f = clamp((bi + j / 8) / n);
      const s = at(f);
      const d = Math.hypot(s[0] - q[0], s[1] - q[1]);
      if (d < bd) [bd, bf] = [d, f];
    }
    return { s: bf, d: bd };
  });
  const dmin = Math.min(...hits.map((h) => h.d));
  p.s = hits
    .filter((h) => h.d <= dmin + diag * 0.12)
    .map((h) => h.s)
    .sort((a, b) => a - b)
    .filter((s, i, a) => !i || s - (a[i - 1] ?? 0) > 0.02);
  p.d = dmin;
  return p;
}

type Seg = [number, number];
/** Covered segments when each start has grown by x (0 to 1) toward its meeting points. */
function reach(p: Part, x: number): Seg[] {
  const { s } = p;
  const k = s.length;
  return s.map((si, i) => {
    const prev = i ? (s[i - 1] ?? 0) : p.closed ? (s[k - 1] ?? 0) - 1 : null;
    const next = i < k - 1 ? (s[i + 1] ?? 1) : p.closed ? (s[0] ?? 0) + 1 : null;
    const l = prev == null ? si : (si - prev) / 2;
    const r = next == null ? 1 - si : (next - si) / 2;
    return [si - x * l, si + x * r];
  });
}
/** The rest of the stroke. */
function invert(p: Part, segs: Seg[]): Seg[] {
  if (!segs.length) return [[0, 1]];
  if (p.closed)
    return segs.map((g, i) => [
      g[1],
      i < segs.length - 1 ? (segs[i + 1]?.[0] ?? 1) : (segs[0]?.[0] ?? 0) + 1,
    ]);
  const out: Seg[] = [];
  let a = 0;
  for (const g of segs) {
    out.push([a, g[0]]);
    a = g[1];
  }
  out.push([a, 1]);
  return out;
}
/** Clipped to the stroke's own resting dash, if it has one (LiveCode's ring). */
function within(p: Part, segs: Seg[]): Seg[] {
  if (!p.iv) return segs;
  const [a, len] = p.iv;
  const out: Seg[] = [];
  for (const [c0, c1] of segs)
    for (const k of [-1, 0, 1]) {
      const x0 = Math.max(a, c0 + k);
      const x1 = Math.min(a + len, c1 + k);
      if (x1 > x0) out.push([x0, x1]);
    }
  return out.sort((u, v) => u[0] - v[0]);
}
function draw(p: Part, segs: Seg[]): void {
  const vis = within(p, segs).filter((g) => g[1] - g[0] > 1e-6);
  if (!vis.length) {
    setStyle(p.el, 'stroke-opacity', '0');
    return;
  }
  setStyle(p.el, 'stroke-opacity', '');
  const o = vis[0]?.[0] ?? 0;
  const arr: number[] = [];
  vis.forEach((g, i) => {
    const gap =
      i < vis.length - 1 ? (vis[i + 1]?.[0] ?? 0) - g[1] : p.closed ? Math.max(0, o + 1 - g[1]) : 1;
    arr.push(g[1] - g[0], gap);
  });
  setStyle(p.el, 'stroke-dasharray', arr.map((v) => (v * p.U).toFixed(3)).join(' '));
  setStyle(p.el, 'stroke-dashoffset', `${(-o * p.U).toFixed(3)}px`);
}
export const DASH = ['stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity'] as const;

export type LineMode = 'in' | 'retract' | 'trace-off';
/** A stroke drawn to x (0 to 1): growing in, retracting to its starts, or traced off from them. */
export const lineTo = (p: Part, mode: LineMode, x: number) =>
  draw(p, mode === 'trace-off' ? invert(p, reach(p, x)) : reach(p, mode === 'retract' ? 1 - x : x));
