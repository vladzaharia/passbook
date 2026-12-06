// The generic animate-in and animate-out for any feature mark: strokes grow from their origins, fills
// arrive after their outline, accents last; out retracts or traces off, accents first. No dust: that
// is the Buddy's alone.
import { clamp, reset, setStyle, stop, tween, unsetStyle } from './core.ts';
import { DASH, type LineMode, lineTo, type Part, parts } from './parts.ts';

const POSE = ['scale', 'opacity', 'transform-box', 'transform-origin'] as const;

/** Scale a part from its own centre (composes with a transform it already has) and fade it. */
function pose(p: Part, sc: number | null, op: number | null): void {
  if (sc != null) {
    if (!p.transformed) {
      setStyle(p.el, 'transform-box', 'fill-box');
      setStyle(p.el, 'transform-origin', 'center');
    }
    setStyle(p.el, 'scale', String(sc));
  }
  if (op != null) setStyle(p.el, 'opacity', String(op));
}

const split = (ps: Part[]) => {
  const lines = ps.filter((p) => p.kind === 'line' && !p.accent);
  return {
    lines,
    body: ps.filter((p) => p.kind !== 'line' && !p.accent),
    acc: ps.filter((p) => p.accent),
    // fill-only marks: the fills carry the build
    solo: !lines.length,
  };
};

/** Animate in over `dur` ms (600). Ends on the rest pose with nothing inline. */
export function grow(svg: SVGSVGElement, dur = 600): Promise<void> {
  reset(svg);
  const T = dur;
  const { lines, body, acc, solo } = split(parts(svg));
  const jobs: Promise<void>[] = [];
  svg.setAttribute('data-pb', 'in');
  for (const p of lines) {
    const delay = p.k * 0.18 * T;
    jobs.push(
      tween(svg, { delay, dur: 0.55 * T, update: (e) => lineTo(p, 'in', e) }).then(() =>
        unsetStyle(p.el, DASH),
      ),
    );
    if (p.fill)
      jobs.push(
        tween(svg, {
          delay: delay + 0.35 * T,
          dur: 0.3 * T,
          ease: 'enter',
          update: (e) => setStyle(p.el, 'fill-opacity', String(e)),
        }).then(() => unsetStyle(p.el, ['fill-opacity'])),
      );
  }
  for (const p of body) {
    const fill = p.kind === 'fill';
    jobs.push(
      tween(svg, {
        delay: solo ? p.k * 0.45 * T : 0.42 * T + p.k * 0.15 * T,
        dur: solo ? 0.4 * T : 0.3 * T,
        ease: fill ? 'emphasized' : 'enter',
        update: (e) => pose(p, fill ? 0.6 + 0.4 * e : null, e),
      }).then(() => unsetStyle(p.el, POSE)),
    );
  }
  // the stagger shrinks with the count so the last accent still ends by T
  const step = Math.min(0.04, 0.02 / Math.max(1, acc.length - 1)) * T;
  acc.forEach((p, i) => {
    const delay = 0.72 * T + i * step;
    jobs.push(
      p.kind === 'line'
        ? tween(svg, { delay, dur: 0.26 * T, update: (e) => lineTo(p, 'in', e) }).then(() =>
            unsetStyle(p.el, DASH),
          )
        : tween(svg, {
            delay,
            dur: 0.26 * T,
            ease: 'pop',
            update: (e, r) => pose(p, e, clamp(r * 3)),
          }).then(() => unsetStyle(p.el, POSE)),
    );
  });
  return Promise.all(jobs).then(() => reset(svg));
}

export type LeaveStyle = Exclude<LineMode, 'in'>;

/** Animate out over `dur` ms (400). Ends with the mark gone (data-pb="gone") until reset. */
export function leave(svg: SVGSVGElement, style: LeaveStyle = 'retract', dur = 400): Promise<void> {
  stop(svg);
  const T = dur;
  const { lines, body, acc, solo } = split(parts(svg));
  const jobs: Promise<void>[] = [];
  svg.setAttribute('data-pb', 'out');
  for (const p of acc)
    jobs.push(
      tween(svg, {
        dur: 0.3 * T,
        ease: 'exit',
        update: (e) => (p.kind === 'line' ? lineTo(p, style, e) : pose(p, 1 - 0.4 * e, 1 - e)),
      }),
    );
  for (const p of body)
    jobs.push(
      tween(svg, {
        delay: solo ? (1 - p.k) * 0.4 * T : 0.1 * T + (1 - p.k) * 0.12 * T,
        dur: solo ? 0.5 * T : 0.35 * T,
        ease: 'exit',
        update: (e) => pose(p, p.kind === 'fill' ? 1 - 0.35 * e : null, 1 - e),
      }),
    );
  for (const p of lines) {
    if (p.fill)
      jobs.push(
        tween(svg, {
          dur: 0.3 * T,
          ease: 'exit',
          update: (e) => setStyle(p.el, 'fill-opacity', String(1 - e)),
        }),
      );
    jobs.push(
      tween(svg, {
        delay: 0.2 * T + (1 - p.k) * 0.15 * T,
        dur: 0.65 * T,
        ease: 'exit',
        update: (e) => lineTo(p, style, e),
      }),
    );
  }
  return Promise.all(jobs).then(() => {
    if (svg.getAttribute('data-pb') === 'out') svg.setAttribute('data-pb', 'gone');
  });
}
