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

/** Montage, Assemble, 460 ms: image, text and pasted panel lift off the sheet and come back in turn. */
export const montage: Signature = (svg) => {
  const [, img, bar] = plain(svg);
  const panel = accent(svg);
  if (!img || !bar || !panel) return null;
  return run(svg, 460, (t) => {
    const off = seg(t, 0, 90, 'exit');
    const piece = (
      el: Element,
      a: number,
      b: number,
      ease: 'emphasized' | 'pop',
      from: { x: number; y: number; r?: number; s?: number },
      o: [number, number],
    ) => {
      const k = t < 90 ? off : 1 - (t < a ? 0 : seg(t, a, b, ease));
      xf(el, { x: from.x * k, y: from.y * k, r: (from.r ?? 0) * k, s: 1 + (from.s ?? 0) * k, o });
      op(el, 1 - k);
    };
    piece(img, 90, 270, 'emphasized', { x: -2.5, y: -2.5 }, [8.75, 8.25]);
    piece(bar, 150, 310, 'emphasized', { x: 0, y: 3 }, [9.5, 17.5]);
    piece(panel, 230, 460, 'pop', { x: 4, y: -2, r: 12, s: 0.25 }, [17.25, 12.5]);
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
