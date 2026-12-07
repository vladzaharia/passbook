import type { BuddyProps } from '../../ui/art/index.ts';

/** Closed lids where the eyes were, and the Zs; the eyes themselves are hidden by the pose (sleep.css). */
const LIDS = 'M41.8 43.2q1.7 2.2 3.4 0M50.8 43.2q1.7 2.2 3.4 0';
const ZZ = 'M70 18h4l-4 4.5h4M78 8h5.5l-5.5 6h5.5';
/** The Zs for the Marquee seat, scaled to 0.8 and drawn where they land: inside the art's 96 x 72 box
 * (no translate, sleep.css), so a screen edge or a neighbouring tile never clips them. */
const ZZ_FIT = 'M74 11h3.2l-3.2 3.6h3.2M80.4 3h4.4l-4.4 4.8h4.4';
/** The same, up and left (letters unmirrored), for a Buddy seated right of the words. */
const ZZ_FIT_LEFT = 'M19 11h3.2l-3.2 3.6h3.2M12.6 3h4.4l-4.4 4.8h4.4';

const marks = (fit?: 'r' | 'l') => (
  <>
    <path data-k="lids" className="m" d={LIDS} />
    <path
      data-k="zz"
      data-fit={fit ? '' : undefined}
      data-side={fit === 'l' ? 'l' : undefined}
      className="m"
      d={fit === 'l' ? ZZ_FIT_LEFT : fit ? ZZ_FIT : ZZ}
    />
  </>
);

/**
 * Buddy asleep, for "Back soon" and a long idle: spread onto the repo Buddy
 * (`<Buddy {...sleep} size="xl-scan" />`). Eyes closed, slow breathing (sleep.css), still under
 * reduced motion.
 */
export const sleep = {
  scene: 'scan',
  pose: 'sleep',
  mood: 'flat',
  front: marks(),
} satisfies BuddyProps;

/** Sleep for the Marquee seat, Zs inside the box: `<Buddy {...sleepSeat} size="fit" />`. `sleep` keeps the scanner's Zs. */
export const sleepSeat = { ...sleep, front: marks('r') } satisfies BuddyProps;

/** Seat sleep with the Zs drifting up and left: `<Buddy {...sleepLeft} />`. */
export const sleepLeft = { ...sleep, front: marks('l') } satisfies BuddyProps;
