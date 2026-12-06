// The PassBook logo (ui/layout/brand-mark.tsx): Clasp in, then a hold and the wink; Clasp reversed
// out. No particles, no extra nodes: the pocket and the smile are drawn by their dashes, the
// passes, eyes and wink move by transform and opacity. The word is the lockup's own (wordmark.css).
import { EYES_MS, FAN_MS, logoT, WINK_MS, WORD_AT_MS, WORD_MS } from '../brand-timing.ts';
import { onStop, setStyle } from './core.ts';
import { bell, mix, op, run, scaleBox, seg } from './kit.ts';
import { lineTo, type Part, parts } from './parts.ts';

const POCKET = [10, 7] as const;
const SMILE = [10, 16] as const;

const rot = (deg: number, x: number, y: number): [number, number] => {
  const r = (deg * Math.PI) / 180;
  return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
};

/** A pass in its group rotated about its foot: f 0 stacked behind the middle one, 1 fanned (rest);
 * `rise` moves it down into the pocket. Solved in the group's frame, so the world pose is exact. */
function pass(el: Element, f: number, rise: number) {
  const n = el.getAttribute('data-p');
  const a = n === '1' ? -18 : n === '3' ? 18 : 0;
  const dx = n === '1' ? 4 : n === '3' ? -4 : 0;
  const [vx, vy] = rot(-a, dx * (1 - f), rise);
  setStyle(el, 'transform-box', 'fill-box');
  setStyle(el, 'transform-origin', '50% 100%');
  setStyle(el, 'translate', `${vx.toFixed(3)}px ${vy.toFixed(3)}px`);
  setStyle(el, 'rotate', `${(-a * (1 - f)).toFixed(3)}deg`);
}

function mark(svg: SVGSVGElement) {
  const own = (sel: string) => svg.querySelector<SVGElement>(`:scope > ${sel}`);
  const pocket = own('rect');
  const smile = own('path');
  // The origins are set for the run only: SSR and the rest markup carry none.
  for (const [el, o] of [
    [pocket, POCKET],
    [smile, SMILE],
  ] as const) {
    if (!el) continue;
    el.setAttribute('data-origin', o.join(','));
    onStop(svg, () => el.removeAttribute('data-origin'));
  }
  const all = parts(svg);
  const part = (el: Element | null): Part | undefined => all.find((p) => p.el === el);
  const eyes = [...svg.querySelectorAll<SVGElement>(':scope > circle')];
  return {
    pk: part(pocket),
    sm: part(smile),
    ps: [...svg.querySelectorAll<SVGElement>('[data-p]')],
    eyes,
    wink: svg.querySelector<SVGElement>('[data-wink]'),
  };
}

/** The word beside the mark follows it: a clip from the left, then the reverse on the way out. */
function word(w: Element | null | undefined, e: number) {
  if (!w) return;
  setStyle(w, 'clip-path', `inset(-20% ${(100 - 100 * e).toFixed(2)}% -20% 0)`);
  setStyle(w, 'translate', `${(-6 * (1 - e)).toFixed(2)}px 0`);
  if (e === 1) unsetWord(w);
}
const unsetWord = (w: Element) => {
  (w as HTMLElement).style.removeProperty('clip-path');
  (w as HTMLElement).style.removeProperty('translate');
};
const keepWord = (svg: SVGSVGElement, w: Element | null | undefined) => {
  if (w) onStop(svg, () => unsetWord(w));
};

const shutEye = (el: Element, y: number) => scaleBox(el, 1, Math.max(0, y));

/** Logo in: Clasp at 0.65x, a hold, then the wink. LOGO_IN_MS. */
export function logoIn(svg: SVGSVGElement, w?: Element | null) {
  const T = logoT();
  const { s } = T;
  const m = mark(svg);
  keepWord(svg, w);
  const fan = (t: number) =>
    m.ps.forEach((el, i) => {
      const start = (230 + i * 30) * s;
      const e = seg(t, start, start + 200 * s, 'emphasized');
      if (t < start + 200 * s) pass(el, 0, 9 * (1 - e));
      else pass(el, seg(t, start + 200 * s, start + 200 * s + FAN_MS, 'pop'), 0);
    });
  return run(svg, T.total, (t) => {
    if (m.pk) lineTo(m.pk, 'in', seg(t, 0, 620 * s, 'standard'));
    if (m.sm) lineTo(m.sm, 'in', seg(t, 200 * s, 500 * s, 'standard'));
    fan(t);
    word(w, seg(t, WORD_AT_MS * s, (WORD_AT_MS + WORD_MS) * s, 'standard'));
    const open = seg(t, 490 * s, 490 * s + EYES_MS, 'pop');
    const raw = seg(t, 490 * s, 490 * s + EYES_MS, 'linear');
    for (const el of m.eyes) {
      op(el, raw * 4);
      const wink = el === m.wink && t >= T.wink;
      shutEye(
        el,
        wink ? 1 - 0.88 * bell(seg(t, T.wink, T.wink + WINK_MS, 'linear')) : mix(0.1, 1, open),
      );
    }
  });
}

/** Logo out: Clasp reversed about its settle. The eyes shut, the passes un-fan and sink, the smile
 * and the pocket retract. LOGO_OUT_MS. */
export function logoOut(svg: SVGSVGElement, w?: Element | null) {
  const T = logoT();
  const { s, settle: L } = T;
  const m = mark(svg);
  keepWord(svg, w);
  return run(svg, L, (t) => {
    word(w, 1 - seg(t, L - 600 * s, L - 280 * s, 'exit'));
    const from = Math.max(0, L - 490 * s - EYES_MS);
    const raw = seg(t, from, from + EYES_MS, 'linear');
    const shut = seg(t, from, from + EYES_MS, 'exit');
    for (const el of m.eyes) {
      op(el, raw ? (1 - raw) * 4 : 1);
      shutEye(el, 1 - 0.9 * shut);
    }
    m.ps.forEach((el, i) => {
      const u = Math.max(0, L - (430 + i * 30) * s - FAN_MS);
      if (t < u + FAN_MS) pass(el, 1 - seg(t, u, u + FAN_MS, 'standard'), 0);
      else pass(el, 0, 9 * seg(t, u + FAN_MS, u + FAN_MS + 200 * s, 'exit'));
    });
    if (m.sm) lineTo(m.sm, 'retract', seg(t, L - 500 * s, L - 200 * s, 'exit'));
    if (m.pk) lineTo(m.pk, 'retract', seg(t, L - 620 * s, L, 'exit'));
  });
}
