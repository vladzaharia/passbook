// The Buddy's entrance, Inflate: the body springs up from flat, the passes unfold, the eyes open on
// a neutral face, then the mood's face arrives with a small hop, then a wink (the default mood only).
// Every Buddy that appears plays it, 0.75x. The goodbyes are Tuck (ask-buddy.ts) and Snap (dust.ts).
import { buddyT, WINK_MS } from '../brand-timing.ts';
import { onStop, setStyle } from './core.ts';
import { bell, mix, op, run, scaleBox, seg } from './kit.ts';

export { askBuddyOut as buddyTuck } from './ask-buddy.ts';

const FLAT = 'M45.9 48.6h4.2';
const FOOT = '50% 100%';
const FACE = '[data-part=eyes],[data-part=joy],[data-part=br]';

/** A card folded into the pocket: f 0 folded and sunk, 1 rest. */
const fold = (el: Element, f: number, sink: number) => {
  const n = el.getAttribute('data-part');
  const a = n === 'c1' ? 18 : n === 'c3' ? -18 : 0;
  setStyle(el, 'rotate', `${(a * (1 - f)).toFixed(3)}deg`);
  setStyle(el, 'translate', `0 ${(sink * (1 - f)).toFixed(3)}px`);
};

/** The parts every Buddy goodbye and entrance moves. */
export function buddyParts(svg: SVGSVGElement) {
  const q = (s: string) => svg.querySelector<SVGElement>(s);
  return {
    body: q('[data-body]'),
    sd: q('[data-part=sd]'),
    cards: ['c1', 'c3', 'c2'].map((n) => q(`[data-part=${n}]`)).filter((el) => el !== null),
    face: [...svg.querySelectorAll<SVGElement>(FACE)],
    look: q('[data-look]'),
    eyes: q('[data-part=eyes]'),
    mood: svg.querySelector('[data-mood]')?.getAttribute('data-mood') ?? '',
    mouth: q('[data-trunk] > path.m:not([data-part])'),
  };
}

/** A flat mouth beside the mood's own, for the neutral first look; gone when the motion stops. */
function neutralMouth(svg: SVGSVGElement, mouth: SVGElement | null) {
  if (!mouth) return null;
  const n = mouth.cloneNode() as SVGElement;
  n.setAttribute('d', FLAT);
  n.setAttribute('data-neutral', '');
  mouth.after(n);
  onStop(svg, () => n.remove());
  return n;
}

/** Inflate. BUDDY_IN_MS. */
export function buddyIn(svg: SVGSVGElement) {
  const b = buddyParts(svg);
  if (!b.body) return null;
  const T = buddyT();
  const { s } = T;
  const flat = b.mood === 'flat';
  const happy = b.mood === 'happy';
  const neutral = flat ? null : neutralMouth(svg, b.mouth);
  const extra = [...svg.querySelectorAll<SVGElement>('[data-part=joy],[data-part=br]')];
  const second = svg.querySelectorAll<SVGElement>('[data-part=eyes] .e')[1] ?? null;
  return run(svg, T.total, (t) => {
    op(svg, seg(t, 0, 120, 'enter'));
    const e = seg(t, 140, 140 + 380 * s, 'pop');
    const r = seg(t, T.face, T.face + 200, 'linear');
    const hop = bell(seg(t, T.face, T.face + 260, 'linear'));
    scaleBox(b.body, mix(1.16, 1, e) + 0.025 * hop, mix(0.18, 1, e) - 0.04 * hop, FOOT);
    if (b.sd) scaleBox(b.sd, mix(1.25, 1, seg(t, 140, 140 + 380 * s, 'standard')), 1);
    for (const [i, el] of b.cards.entries())
      fold(el, seg(t, 140 + (280 + i * 50) * s, 140 + (620 + i * 50) * s, 'pop'), 16);
    const open = seg(t, T.open, T.open + 140, 'emphasized');
    for (const el of b.face) scaleBox(el, 1, Math.max(0, open));
    // 0 the neutral face, 1 the mood's
    const swap = seg(t, T.face, T.face + 200, 'pop');
    if (neutral && b.mouth) {
      op(neutral, 1 - Math.min(1, r * 2));
      op(b.mouth, Math.min(1, r * 2));
      scaleBox(b.mouth, 1, 0.15 + 0.85 * swap);
    }
    for (const el of extra) {
      op(el, r);
      setStyle(el, 'translate', `0 ${(1.2 * (1 - swap)).toFixed(3)}px`);
    }
    if (happy) op(b.eyes, 1 - r);
    if (!b.mood && second && t >= T.wink)
      scaleBox(second, 1, 1 - 0.88 * bell(seg(t, T.wink, T.wink + WINK_MS, 'linear')));
  });
}
