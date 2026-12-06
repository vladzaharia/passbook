// Helpers the signatures share. Only translate, rotate, scale, opacity and stroke-dashoffset move (a
// dasharray is set once, never tweened); each signature runs on one linear timeline.
import { clamp, EASE, type Ease, type EaseName, onStop, setStyle, tween } from './core.ts';

export { clamp, EASE };

const NS = 'http://www.w3.org/2000/svg';

export const geo = (svg: SVGSVGElement) =>
  [...svg.querySelectorAll<SVGElement>('path,rect,circle,line')].filter(
    (el) => !el.closest('defs,mask,[data-temp]'),
  );
/** Geometry outside the accent, in document order. */
export const plain = (svg: SVGSVGElement) => geo(svg).filter((el) => !el.closest('[data-accent]'));
export const accent = (svg: SVGSVGElement) => svg.querySelector<SVGElement>('[data-accent]');
/** An element's `data-o` pivot, in viewBox units. */
export const pivot = (el: Element | null, dflt: [number, number]): [number, number] => {
  const [x, y] = (el?.getAttribute('data-o') ?? '').split(',').map(Number);
  return x != null && y != null && !Number.isNaN(x) && !Number.isNaN(y) ? [x, y] : dflt;
};

/** Eased progress of t through [a, b]. */
export const seg = (t: number, a: number, b: number, ease: EaseName | Ease = 'standard') => {
  const p = clamp((t - a) / (b - a));
  return typeof ease === 'function' ? ease(p) : EASE[ease](p);
};
export const mix = (a: number, b: number, e: number) => a + (b - a) * e;
/** 0 at both ends, 1 in the middle. */
export const bell = (p: number) => Math.sin(Math.PI * clamp(p));

export interface Xf {
  x?: number;
  y?: number;
  r?: number;
  s?: number;
  sx?: number;
  sy?: number;
  /** Origin in viewBox units. */
  o?: [number, number];
}
/** One transform per element per frame. */
export function xf(
  el: Element | null,
  { x = 0, y = 0, r = 0, s = 1, sx, sy, o = [12, 12] }: Xf = {},
) {
  if (!el) return;
  setStyle(el, 'transform-box', 'view-box');
  setStyle(el, 'transform-origin', `${o[0]}px ${o[1]}px`);
  setStyle(el, 'translate', `${x.toFixed(3)}px ${y.toFixed(3)}px`);
  setStyle(el, 'rotate', `${r.toFixed(3)}deg`);
  setStyle(el, 'scale', sx != null ? `${sx.toFixed(4)} ${(sy ?? sx).toFixed(4)}` : s.toFixed(4));
}
export const op = (el: Element | null, v: number) => {
  if (el) setStyle(el, 'opacity', clamp(v).toFixed(3));
};
/** Scale about a point of the element's own box ('50% 100%' is its foot). */
export function scaleBox(el: Element | null, sx: number, sy = sx, origin = 'center') {
  if (!el) return;
  setStyle(el, 'transform-box', 'fill-box');
  setStyle(el, 'transform-origin', origin);
  setStyle(el, 'scale', `${sx.toFixed(4)} ${sy.toFixed(4)}`);
}
export const offset = (el: Element, v: number) =>
  setStyle(el, 'stroke-dashoffset', `${v.toFixed(3)}px`);

const length = (el: Element) => (el as SVGGeometryElement).getTotalLength?.() || 1;
/** A stroke drawn by its dash offset alone: dasharray L L set once, offset L (hidden) to 0 (drawn). */
export function dash(el: Element | null): (f: number) => void {
  if (!el) return () => {};
  const L = length(el);
  setStyle(el, 'stroke-dasharray', `${L} ${L}`);
  return (f) => setStyle(el, 'stroke-dashoffset', `${(L * (1 - f)).toFixed(3)}px`);
}

/** One linear timeline of T ms; `fn(t)` poses everything at time t. */
export const run = (svg: SVGSVGElement, T: number, fn: (t: number) => void) =>
  tween(svg, { dur: T, ease: 'linear', update: (_, p) => fn(p * T) });

/** A part that exists only for the run (a reader line, a ghost), removed when the motion stops. */
export function temp(svg: SVGSVGElement, d: string, color: string, w = 1.5): SVGPathElement {
  const el = document.createElementNS(NS, 'path');
  el.setAttribute('d', d);
  el.setAttribute('data-temp', '');
  el.setAttribute('fill', 'none');
  el.setAttribute('stroke-width', String(w));
  el.setAttribute('stroke-linecap', 'round');
  el.style.stroke = color;
  svg.insertBefore(el, svg.firstChild);
  onStop(svg, () => el.remove());
  return el;
}
