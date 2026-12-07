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

/** Its own plug, held out at its side; the cord trails down past the edge. */
const PLUG = (
  <>
    <path data-k="cord" d="M12 40.5c0 6 3 9 1 15s-2 10 0 16.5" />
    <g data-k="plug">
      <path d="M9.5 30.5v-4M14.5 30.5v-4" />
      <rect className="o" x="5.5" y="30.5" width="13" height="10" rx="3" />
      {paws(36, 5.5, 18.5)}
    </g>
  </>
);

export const unplugged = {
  scene: 'scan',
  pose: 'unplugged',
  front: PLUG,
  beat: 'jiggle',
} satisfies BuddyProps;
