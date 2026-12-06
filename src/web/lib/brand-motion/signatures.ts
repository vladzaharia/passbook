// One signature per mechanism brand, on the final marks as generated: parts are found by document
// order and data-accent, never by editing the mark. A form that lacks the parts (mono, small) rests.
import {
  accent,
  bell,
  clamp,
  dash,
  EASE as E,
  geo,
  mix,
  offset,
  op,
  pivot,
  plain,
  run,
  scaleBox,
  seg,
  temp,
  xf,
} from './kit.ts';

/** Plays on a mark; null when the mark lacks the parts (nothing moved). */
export type Signature = (svg: SVGSVGElement) => Promise<void> | null;

/** LiveCode, New code, 460 ms: the ring runs one fast lap by its dash offset and the modules pop in turn. */
export const liveCode: Signature = (svg) => {
  const ring = [...svg.querySelectorAll('.lc-seg,.lc-head')].map(
    (el) => [el, Number.parseFloat(el.getAttribute('stroke-dashoffset') ?? '') || 0] as const,
  );
  const mods = [...svg.querySelectorAll('.lc-m')];
  if (!ring.length) return null;
  return run(svg, 460, (t) => {
    const e = seg(t, 0, 460, 'standard');
    for (const [el, o0] of ring) offset(el, o0 - 100 * e);
    mods.forEach((m, i) => {
      const p = clamp((t - (90 + i * 70)) / 220);
      scaleBox(m, p < 0.3 ? mix(1, 0.4, E.exit(p / 0.3)) : mix(0.4, 1, E.pop((p - 0.3) / 0.7)));
    });
  });
};

/** TrueTag and Tag, Tap: the card lifts and drops onto a reader line with a small squash; its field
 * pulses outward once (a ghost of each arc travels out). TrueTag's seal lifts off and strikes in at
 * contact. The reader line and the ghosts exist only during the motion. */
const tap =
  (sealed: boolean): Signature =>
  (svg) => {
    const g = geo(svg);
    const card = g[0] ?? null;
    const seal = sealed ? accent(svg) : null;
    const arcs = g.find((el) => el !== card && el !== seal) ?? null;
    if (!card || !arcs || (sealed && !seal)) return null;
    const T = sealed ? 470 : 460;
    const hit = 230;
    const ly = 21.5;
    const pv: [number, number] = [12, ly - 1];
    const fo = pivot(arcs, [5, 12]);
    const so = pivot(seal, [19, 17]);
    const c = sealed ? 'var(--f1, var(--ink, currentColor))' : 'var(--ink, currentColor)';
    const L = temp(svg, `M12 ${ly}H3`, c);
    const R = temp(svg, `M12 ${ly}H21`, c);
    const dl = dash(L);
    const dr = dash(R);
    const stroke = getComputedStyle(arcs).stroke || arcs.style.stroke;
    const ghosts = (arcs.getAttribute('d') ?? '')
      .split(/(?=M)/)
      .map((d) => temp(svg, d.trim(), stroke, 2));
    return run(svg, T, (t) => {
      const up = seg(t, 0, 140, 'standard') * (1 - seg(t, 140, hit, 'exit'));
      const st = clamp((t - hit) / (T - hit));
      const bounce = t > hit ? -0.5 * Math.exp(-5 * st) * Math.sin(2.2 * Math.PI * st) : 0;
      const squash = t > hit ? 1 - 0.05 * bell(clamp((t - hit) / 90)) : 1;
      const pose = {
        y: -3 * up + bounce,
        r: -6 * up,
        sx: 1 + (1 - squash) * 0.6,
        sy: squash,
        o: pv,
      };
      xf(card, pose);
      // Tag: the field, its accent, swells at contact
      const kick = sealed ? 0 : 0.1 * bell(clamp((t - hit) / 160));
      xf(arcs, { ...pose, sx: pose.sx + kick, sy: pose.sy + kick, o: sealed || t < hit ? pv : fo });
      op(arcs, 1 - 0.6 * bell(clamp((t - hit) / 200)));
      ghosts.forEach((gh, i) => {
        const p = clamp((t - hit - i * 45) / 170);
        xf(gh, { x: 2 * E.enter(p), y: bounce, s: 1 + 0.08 * p, o: fo });
        op(gh, p > 0 ? bell(Math.min(1, p * 1.6 + 0.2)) * (1 - p) * 1.6 : 0);
      });
      const drawn = seg(t, 30, 190, 'standard');
      dl(drawn);
      dr(drawn);
      const lo = t < hit ? 0.8 : t < hit + 60 ? 1 : 1 - seg(t, hit + 60, T, 'exit');
      op(L, lo);
      op(R, lo);
      if (!seal) return;
      if (t < hit) {
        const p = seg(t, 0, 110, 'exit');
        xf(seal, { ...pose, sx: 1 + 0.35 * p, sy: 1 + 0.35 * p, o: so });
        op(seal, 1 - p);
      } else {
        const p = clamp((t - hit) / 150);
        const sc = mix(1.8, 1, E.pop(p));
        xf(seal, { y: bounce, sx: sc, sy: sc, o: so });
        op(seal, clamp(p * 5));
      }
    });
  };
export const trueTag = tap(true);
export const tag = tap(false);

/** PassPrint, Feed, 460 ms: the card is drawn back into the sheet, then feeds out; its line prints as it lands. */
export const passPrint: Signature = (svg) => {
  const [back, , card, line] = geo(svg);
  if (!back || !card || !line) return null;
  const print = dash(line);
  return run(svg, 460, (t) => {
    const k = seg(t, 0, 110, 'exit') * (1 - seg(t, 110, 380, 'emphasized'));
    for (const el of [card, line]) {
      xf(el, { x: 3.2 * k, y: -3.6 * k, o: [9, 15.75] });
      op(el, 1 - 0.9 * k);
    }
    print(t < 110 ? 1 - seg(t, 0, 110, 'exit') : seg(t, 290, 460, 'standard'));
    // the sheet gives as the card leaves it
    const kick = bell(clamp((t - 120) / 200));
    xf(back, { x: 0.35 * kick, y: -0.35 * kick, o: [15, 10] });
  });
};

/** BadgeIn, Tip in, 440 ms: the badge rises upright about its clip, tips into its tilt with a small
 * overshoot, and the tap arc fires once. */
export const badgeIn: Signature = (svg) => {
  const [badge] = plain(svg);
  const arc = accent(svg);
  if (!badge || !arc) return null;
  const fire = dash(arc);
  const clip = pivot(badge, [9.25, 6.65]);
  return run(svg, 440, (t) => {
    let r: number;
    let x: number;
    if (t < 140) {
      const e = seg(t, 0, 140, 'standard');
      [r, x] = [10 * e, -0.8 * e];
    } else if (t < 280) {
      const e = seg(t, 140, 280, 'emphasized');
      [r, x] = [mix(10, -4, e), mix(-0.8, 0.6, e)];
    } else {
      const e = E.pop(clamp((t - 280) / 160));
      [r, x] = [mix(-4, 0, e), mix(0.6, 0, e)];
    }
    xf(badge, { x, r, o: clip });
    if (t < 220) {
      op(arc, 1 - seg(t, 0, 60, 'exit'));
      fire(1);
    } else {
      op(arc, 1);
      fire(seg(t, 220, 380, 'standard'));
    }
    const k = bell(clamp((t - 300) / 140));
    xf(arc, { x: 0.6 * k, y: -0.6 * k, o: [14, 8.5] });
  });
};

/** AutoUp, Step up, 440 ms: the stub crouches, steps up a level and settles; its chevron fires upward
 * and a fresh one rises into place. */
export const autoUp: Signature = (svg) => {
  const [stub] = plain(svg);
  const chev = accent(svg);
  if (!stub || !chev) return null;
  return run(svg, 440, (t) => {
    let y: number;
    let sy: number;
    if (t < 100) {
      const e = seg(t, 0, 100, 'standard');
      [y, sy] = [0.8 * e, 1 - 0.05 * e];
    } else if (t < 240) {
      const e = seg(t, 100, 240, 'emphasized');
      [y, sy] = [mix(0.8, -3, e), mix(0.95, 1.02, e)];
    } else {
      const e = E.pop(clamp((t - 240) / 200));
      [y, sy] = [mix(-3, 0, e), mix(1.02, 1, e)];
    }
    xf(stub, { y, sx: 1, sy, o: [12, 19.5] });
    if (t < 100) {
      xf(chev, { y });
      op(chev, 1);
    } else if (t < 220) {
      const e = seg(t, 100, 220, 'exit');
      xf(chev, { y: y - 3.2 * e });
      op(chev, 1 - e);
    } else {
      const e = seg(t, 220, 400, 'enter');
      xf(chev, { y: y + 2.6 * (1 - e) });
      op(chev, e);
    }
  });
};

/** Greenlight, on 460 ms: the lamp lights and the core pops (0-200), then each ray slides out from the
 * lamp on its own, inner first (160-300, 240-380, 320-460). Off, 420 ms, runs it back: rays 0-120,
 * 80-200, 160-280, then lamp and core 240-420. Parts are found by data-gl; a form without them rests. */
const GL_OFF = {
  lamp: { o: 0.35 },
  core: { o: 0, s: 0.4 },
  ray1: { o: 0, x: -1.6, y: 0.8 },
  ray2: { o: 0, x: -2, y: 0 },
  ray3: { o: 0, x: -1.6, y: -0.8 },
} as const;
type GlPart = keyof typeof GL_OFF;
const GL_ON: Record<'in' | 'out', readonly (readonly [GlPart, number, number])[]> = {
  in: [
    ['lamp', 0, 200],
    ['core', 0, 200],
    ['ray1', 160, 300],
    ['ray2', 240, 380],
    ['ray3', 320, 460],
  ],
  out: [
    ['ray3', 0, 120],
    ['ray2', 80, 200],
    ['ray1', 160, 280],
    ['core', 240, 420],
    ['lamp', 240, 420],
  ],
};
/** k: 0 off, 1 lit (the core may overshoot above 1). */
function glPose(el: Element, part: GlPart, k: number) {
  const f: { o: number; s?: number; x?: number; y?: number } = GL_OFF[part];
  const o = pivot(el, [9, 12]);
  const c = clamp(k);
  op(el, mix(f.o, 1, c));
  if (f.s != null) xf(el, { s: k <= 1 ? mix(f.s, 1, k) : k, o });
  else if (f.x != null) xf(el, { x: f.x * (1 - c), y: (f.y ?? 0) * (1 - c), o });
}
const greenlight =
  (dir: 'in' | 'out'): Signature =>
  (svg) => {
    const parts = GL_ON[dir].flatMap(([p, a, b]) => {
      const el = svg.querySelector(`[data-gl=${p}]`);
      return el ? [[el, p, a, b] as const] : [];
    });
    if (!parts.length) return null;
    return run(svg, dir === 'in' ? 460 : 420, (t) => {
      for (const [el, p, a, b] of parts) {
        if (dir === 'out') glPose(el, p, 1 - seg(t, a, b, 'exit'));
        else if (p !== 'core') glPose(el, p, seg(t, a, b, 'enter'));
        else {
          const r = clamp((t - a) / (b - a)); // 0.4 -> 1.15 at 70% -> 1
          const s =
            r < 0.7 ? mix(0.4, 1.15, E.enter(r / 0.7)) : mix(1.15, 1, E.standard((r - 0.7) / 0.3));
          op(el, clamp(r * 3));
          xf(el, { s, o: pivot(el, [9, 12]) });
        }
      }
    });
  };
export const greenlightOn = greenlight('in');
/** Ends on the off pose; the caller unmounts or stops it. */
export const greenlightOff = greenlight('out');
