import type { BuddyAim, BuddyProps } from '../../ui/art/index.ts';

/**
 * Held poses for the Marquee, spread onto the repo Buddy like `sleep`:
 * `<Buddy {...aim('left')} size="fit" immediate />`. Each paints its end pose at once (poses.css);
 * the named beat plays once after it (under 480 ms, transform and opacity). Drop `beat` for the
 * pose alone; reduced motion shows the still.
 */
export const aim = (to: BuddyAim) =>
  ({ scene: 'scan', pose: 'aim', aim: to, beat: 'point' }) satisfies BuddyProps;

/** Paws, in the body's fill, gripping what it holds. */
const paws = (y: number, l: number, r: number) => (
  <>
    <ellipse className="o" cx={l} cy={y} rx="2.4" ry="3" />
    <ellipse className="o" cx={r} cy={y} rx="2.4" ry="3" />
  </>
);

/** Its violet pass, out of the fan (card "in" hides it there), held up sideways over its head:
 * above the lower third, so it reads when the screen edge cuts the legs off. */
const CARD = (
  <g data-k="hold">
    <rect className="c2" x="35" y="15" width="26" height="17" rx="3" />
    <path className="hl" d="M39 20h8" />
    {paws(28, 35, 61)}
  </g>
);

export const hold = {
  scene: 'scan',
  pose: 'hold',
  card: 'in',
  front: CARD,
  beat: 'present',
} satisfies BuddyProps;

/** Its own plug, held out at its side; the cord trails down inside the box (96 x 72), clear of the
 * left edge at the tilt and the jiggle. */
const PLUG = (
  <>
    <path data-k="cord" d="M14 39.7c0 6 2.5 8.5 1 14s-2 9 0 14.5" />
    <g data-k="plug">
      <path d="M11.9 31.2v-3.4M16.1 31.2v-3.4" />
      <rect className="o" x="8.5" y="31.2" width="11" height="8.5" rx="2.5" />
      <ellipse className="o" cx="8.5" cy="35.9" rx="2" ry="2.55" />
      <ellipse className="o" cx="19.5" cy="35.9" rx="2" ry="2.55" />
    </g>
  </>
);

export const unplugged = {
  scene: 'scan',
  pose: 'unplugged',
  front: PLUG,
  beat: 'jiggle',
} satisfies BuddyProps;
