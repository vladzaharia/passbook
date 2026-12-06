// Snap, the Buddy's dust-away goodbye, 2.9 s. It notices (the face widens and glances), then erodes
// along a diagonal front from the top left to the bottom right into ash in its own colours; the
// face holds alone, then blinks out. Lazy and the Buddy's alone: never on the logo or a feature
// mark. The ash is a capped set of temp circles moved by transform and opacity only.
import { SNAP_MS } from '../brand-timing.ts';
import { buddyParts } from './buddy.ts';
import { onStop, setStyle } from './core.ts';
import { bell, mix, op, run, scaleBox, seg } from './kit.ts';
import { parts } from './parts.ts';

const NS = 'http://www.w3.org/2000/svg';
const ERODE_FROM = 240;
const ERODE_MS = 1800;
const PART_MS = 360;
const BLINK_AT = 2300;
export const ASH_DESKTOP = 120;
export const ASH_SMALL = 60;

/** A small seeded generator: the same Buddy turns to the same ash. */
const rng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
};

const ashCount = () =>
  typeof matchMedia === 'function' && matchMedia('(min-width: 640px)').matches
    ? ASH_DESKTOP
    : ASH_SMALL;

const colour = (el: Element) => {
  const cs = getComputedStyle(el);
  const fill = cs.fill;
  return fill && fill !== 'none'
    ? fill
    : cs.stroke && cs.stroke !== 'none'
      ? cs.stroke
      : 'currentColor';
};

/** Snap. SNAP_MS. */
export function buddySnap(svg: SVGSVGElement) {
  const b = buddyParts(svg);
  if (!b.body) return null;
  const all = parts(svg);
  const faceEls = new Set(b.face.flatMap((f) => [f, ...f.querySelectorAll('*')]));
  const eroding = all.filter(
    (p) => !faceEls.has(p.el) && !p.el.closest('[data-part=eyes],[data-part=joy],[data-part=br]'),
  );
  // position along the front: top left 0 to bottom right 1
  const along = (p: { c: [number, number] }) => p.c[0] + 0.9 * p.c[1];
  const lo = Math.min(...eroding.map(along));
  const hi = Math.max(...eroding.map(along));
  const k = (p: { c: [number, number] }) => (hi > lo ? (along(p) - lo) / (hi - lo) : 0);
  const rand = rng(48);
  setStyle(svg, 'overflow', 'visible');
  const n = Math.min(ashCount(), 200);
  const ash = Array.from({ length: n }, (_, i) => {
    const src = eroding[Math.floor(rand() * eroding.length)];
    const el = document.createElementNS(NS, 'circle');
    const c = src?.c ?? [48, 40];
    el.setAttribute('data-temp', '');
    el.setAttribute('data-ash', '');
    el.setAttribute('aria-hidden', 'true');
    el.setAttribute('pointer-events', 'none');
    el.setAttribute('cx', (c[0] + (rand() - 0.5) * 12).toFixed(2));
    el.setAttribute('cy', (c[1] + (rand() - 0.5) * 10).toFixed(2));
    el.setAttribute('r', (0.5 + rand() * 0.7).toFixed(2));
    el.setAttribute('fill', src ? colour(src.el) : 'currentColor');
    el.setAttribute('stroke', 'none');
    el.style.opacity = '0';
    svg.append(el);
    onStop(svg, () => el.remove());
    const at = ERODE_FROM + (src ? k(src) : i / n) * (ERODE_MS - PART_MS) + rand() * 160;
    return { el, at, life: 800 + rand() * 300, dx: 6 + rand() * 12, dy: -(4 + rand() * 12) };
  });
  const done = run(svg, SNAP_MS, (t) => {
    // notices: the face widens, glances
    const widen = seg(t, 0, 180, 'pop');
    for (const el of b.face) scaleBox(el, 1 + 0.1 * widen, 1 + 0.28 * widen);
    const glance = seg(t, 120, 340, 'emphasized') - seg(t, 1060, 1340, 'standard');
    if (b.look) {
      setStyle(
        b.look,
        'translate',
        `${(-1.6 * glance).toFixed(3)}px ${(-1.3 * glance).toFixed(3)}px`,
      );
    }
    for (const p of eroding) {
      const f = seg(
        t,
        ERODE_FROM + k(p) * (ERODE_MS - PART_MS),
        ERODE_FROM + k(p) * (ERODE_MS - PART_MS) + PART_MS,
        'exit',
      );
      op(p.el, 1 - f);
      scaleBox(p.el, mix(1, 0.7, f));
    }
    for (const a of ash) {
      const p = seg(t, a.at, a.at + a.life, 'linear');
      op(a.el, p ? bell(p) * 0.9 : 0);
      setStyle(a.el, 'translate', `${(a.dx * p).toFixed(3)}px ${(a.dy * p).toFixed(3)}px`);
    }
    const out = seg(t, BLINK_AT, BLINK_AT + 200, 'exit');
    if (out)
      for (const el of b.face) {
        scaleBox(el, 1 + 0.1 * widen, mix(1.28, 0.1, out));
        op(el, 1 - out);
      }
  });
  // The ash is gone with the run, not left in the svg.
  return done.then(() => {
    for (const a of ash) a.el.remove();
  });
}
