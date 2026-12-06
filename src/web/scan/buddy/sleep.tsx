import type { BuddyProps } from '../../ui/art/index.ts';

/** Closed lids where the eyes were, and the Zs; the eyes themselves are hidden by the pose (sleep.css). */
const LIDS = 'M41.8 43.2q1.7 2.2 3.4 0M50.8 43.2q1.7 2.2 3.4 0';
const ZZ = 'M70 18h4l-4 4.5h4M78 8h5.5l-5.5 6h5.5';

const marks = (
  <>
    <path data-k="lids" className="m" d={LIDS} />
    <path data-k="zz" className="m" d={ZZ} />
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
  front: marks,
} satisfies BuddyProps;
