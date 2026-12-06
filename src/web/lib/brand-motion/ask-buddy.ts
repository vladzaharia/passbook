// Ask Buddy is the app's own Buddy face: never drawn or stroked in, it moves as the Buddy does. In is
// the Buddy's Inflate at mark pace, the signature a wink, out a short tuck. No dust, no snap.
import { bell, clamp, mix, op, run, scaleBox, seg } from './kit.ts';

const shut = (p: number) => 1 - 0.9 * bell(p); // a blink: open, closed in the middle, open

function buddy(svg: SVGSVGElement) {
  const q = (s: string) => svg.querySelector(s);
  const look = q('[data-look]');
  return {
    body: q('[data-body]'),
    cards: ['[data-c]', '[data-letter]', '[data-thumb]'].map(q).filter((el) => el !== null),
    eyes: look ? [...look.querySelectorAll('path')] : [],
    wink: q('[data-wink]'),
    smile: q('[data-smile]'),
  };
}
const FOOT = '50% 100%';

/** The wink, 320 ms, with a small hop. */
export const wink = (svg: SVGSVGElement) => {
  const b = buddy(svg);
  if (!b.body || !b.wink) return null;
  return run(svg, 320, (t) => {
    scaleBox(b.wink, 1, shut(seg(t, 0, 220, 'linear')));
    const hop = bell(seg(t, 40, 300, 'linear'));
    scaleBox(b.body, 1 + 0.02 * hop, 1 - 0.035 * hop, FOOT);
    scaleBox(b.smile, 1 + 0.12 * hop, 1 + 0.25 * hop);
  });
};

const INFLATE_MS = 1160;
/** Inflate, 1160 ms: the body springs up from flat, the passes unfold, the eyes open on a neutral
 * face, the smile arrives with a hop, then the wink. */
export const askBuddyIn = (svg: SVGSVGElement) => {
  const b = buddy(svg);
  if (!b.body) return null;
  return run(svg, INFLATE_MS, (t) => {
    op(svg, seg(t, 0, 100, 'enter'));
    const e = seg(t, 80, 400, 'pop');
    const hop = bell(seg(t, 760, 980, 'linear'));
    scaleBox(b.body, mix(1.16, 1, e) + 0.02 * hop, mix(0.18, 1, e) - 0.035 * hop, FOOT);
    b.cards.forEach((el, i) => {
      const c = seg(t, 300 + i * 45, 560 + i * 45, 'pop');
      scaleBox(el, mix(0.6, 1, c), c, FOOT);
      op(el, clamp(c * 3));
    });
    const open = seg(t, 520, 620, 'emphasized');
    for (const el of b.eyes)
      scaleBox(
        el,
        1,
        el === b.wink && t > 960 ? shut(seg(t, 960, 1160, 'linear')) : mix(0.1, 1, open),
      );
    scaleBox(b.smile, 1, mix(0.12, 1, seg(t, 760, 900, 'pop')));
    op(b.smile, t < 520 ? 0 : 1);
  });
};

/** Tuck, 280 ms: shrinks to its foot and fades. */
export const askBuddyOut = (svg: SVGSVGElement) => {
  const b = buddy(svg);
  return run(svg, 280, (t) => {
    const e = seg(t, 0, 280, 'exit');
    scaleBox(b.body, mix(1, 0.6, e), mix(1, 0.6, e), FOOT);
    op(svg, 1 - e);
  });
};
