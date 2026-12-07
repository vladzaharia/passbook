import type { BuddyProps } from '../../ui/art/index.ts';

/** Closed lids where the eyes were, and the Zs; the eyes themselves are hidden by the pose (sleep.css). */
const LIDS = 'M41.8 43.2q1.7 2.2 3.4 0M50.8 43.2q1.7 2.2 3.4 0';
const ZZ = 'M70 18h4l-4 4.5h4M78 8h5.5l-5.5 6h5.5';
/** The same Zs up and left (letters unmirrored), for a Buddy seated right of the words. */
const ZZ_LEFT = 'M22 18h4l-4 4.5h4M12.5 8h5.5l-5.5 6h5.5';

const marks = (left?: boolean) => (
  <>
    <path data-k="lids" className="m" d={LIDS} />
    <path data-k="zz" data-side={left ? 'l' : undefined} className="m" d={left ? ZZ_LEFT : ZZ} />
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

/** Sleep with the Zs drifting up and left: `<Buddy {...sleepLeft} />`. */
export const sleepLeft = { ...sleep, front: marks(true) } satisfies BuddyProps;
