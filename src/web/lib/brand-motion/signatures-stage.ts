// Signatures for the surface brands: Montage, Marquee, Lobby and Rehearsal.
import {
  accent,
  bell,
  clamp,
  dash,
  EASE as E,
  mix,
  op,
  pivot,
  plain,
  run,
  seg,
  xf,
} from './kit.ts';
import type { Signature } from './signatures.ts';

/** Montage, Compose, 460 ms: the picture clears off the poster, the ridge is laid in by its dash as it
 * settles, then the sun rises into place over it and the poster gives once. */
export const montage: Signature = (svg) => {
  const [poster, ridge] = plain(svg);
  const sun = accent(svg);
  if (!poster || !ridge || !sun) return null;
  const lay = dash(ridge);
  const so = pivot(sun, [15, 8]);
  return run(svg, 460, (t) => {
    if (t < 90) {
      const clear = seg(t, 0, 90, 'exit');
      op(ridge, 1 - clear);
      op(sun, 1 - clear);
      xf(sun, { y: 1.5 * clear, o: so });
      return;
    }
    op(ridge, t < 105 ? 0 : 1);
    lay(seg(t, 90, 300, 'standard'));
    xf(ridge, { y: 1.2 * (1 - seg(t, 90, 300, 'emphasized')), o: [12, 15] });
    const p = clamp((t - 240) / 220);
    const sc = mix(0.6, 1, E.pop(p));
    xf(sun, { y: 4 * (1 - E.pop(p)), sx: sc, sy: sc, o: so });
    op(sun, clamp(p * 3));
    const give = bell(clamp((t - 280) / 180));
    xf(poster, { sx: 1 + 0.025 * give, sy: 1 - 0.02 * give, o: [12, 21.5] });
  });
};

/** Marquee, Chase, 450 ms: the bulbs go dark, a light chases left to right and leaves each lit, the
 * centre bulb (the accent) biggest; the headline flickers on as the chase ends. */
export const marquee: Signature = (svg) => {
  const [, head, ...dots] = plain(svg);
  const centre = accent(svg);
  if (!head || !centre) return null;
  const bulbs = [...dots, centre]
    .map((el) => ({ el, x: pivot(el, [12, 4])[0], big: el === centre ? 0.45 : 0.7 }))
    .sort((a, b) => a.x - b.x);
  return run(svg, 450, (t) => {
    const dim = seg(t, 0, 60, 'exit');
    bulbs.forEach(({ el, x, big }, i) => {
      const a = 60 + i * 55;
      const p = clamp((t - a) / 170);
      op(el, t < a ? 1 - 0.8 * dim : mix(0.2, 1, E.enter(clamp(p * 2.5))));
      const s = 1 + big * bell(p);
      xf(el, { sx: s, sy: s, o: [x, 4] });
    });
    op(head, 1 - 0.65 * bell(clamp((t - 300) / 150)));
  });
};

/** Lobby, Wake, 430 ms: the tablet dims asleep, a touch wakes it, and the prompt types on. */
export const lobby: Signature = (svg) => {
  const [, tablet] = plain(svg);
  const prompt = accent(svg);
  if (!tablet || !prompt) return null;
  const type = dash(prompt);
  return run(svg, 430, (t) => {
    const sleep = seg(t, 0, 90, 'exit');
    const wake = seg(t, 90, 260, 'pop');
    const s = t < 90 ? 1 - 0.035 * sleep : mix(0.965, 1, wake);
    xf(tablet, { sx: s, sy: s, o: [12, 16] });
    op(tablet, t < 90 ? 1 - 0.5 * sleep : mix(0.5, 1, wake));
    xf(prompt, { sx: s, sy: s, o: [12, 16] });
    if (t < 90) {
      op(prompt, 1 - sleep);
      type(1);
    } else {
      op(prompt, t < 190 ? 0 : 1);
      type(seg(t, 190, 430, 'standard'));
    }
  });
};

/** Rehearsal, Curtains part, 480 ms: the drapes swing shut from their tie points, then part wide with
 * a small overshoot; the spike-tape mark pops on the cleared stage. */
export const rehearsal: Signature = (svg) => {
  const [, left, right] = plain(svg);
  const x = accent(svg);
  if (!left || !right || !x) return null;
  const C = 32;
  return run(svg, 480, (t) => {
    const shut = seg(t, 0, 130, 'standard');
    const k = shut * (1 - (t < 150 ? 0 : E.pop(clamp((t - 150) / 270))));
    xf(left, { r: -C * k, o: [9.5, 2.5] });
    xf(right, { r: C * k, o: [14.5, 2.5] });
    if (t < 330) {
      op(x, 1 - shut);
      xf(x, { o: [12, 17.5] });
    } else {
      const p = clamp((t - 330) / 150);
      op(x, clamp(p * 3));
      const s = mix(1.5, 1, E.pop(p));
      xf(x, { sx: s, sy: s, o: [12, 17.5] });
    }
  });
};
