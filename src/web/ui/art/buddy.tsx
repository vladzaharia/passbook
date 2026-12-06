import { useContext, useLayoutEffect } from 'react';
import { prefersReducedMotion } from '../../lib/motion.ts';
import { BuddyArt, type BuddyProps } from './buddy-art.tsx';
import { BuddyMotionContext } from './buddy-motion-context.ts';
import { useRegisterBuddy } from './presence.ts';
import { useScene } from './replay.ts';

export type { BuddyProps, BuddyScene } from './buddy-art.tsx';

/**
 * The mascot seated on its host's top edge (art-wallet.css): the host is position: relative and
 * leaves 11/12 of the art's height free above that edge. It falls onto the edge as it mounts. One
 * per view; decorative. Its scene runs once in view and replays on a click (replay.ts).
 */
export function Buddy({ replay, ...props }: BuddyProps) {
  const { ref } = useScene<HTMLSpanElement>(
    !props.still && ((props.scene ?? 'beat') !== 'beat' || (!!props.immediate && !!props.beat)),
    replay,
    { immediate: props.immediate },
  );
  useRegisterBuddy();
  const motion = useContext(BuddyMotionContext);
  const inflates = !props.still && !props.landed;
  // Inflate (lib/brand-motion/buddy.ts): hidden from the first paint, then the lazy chunk plays it;
  // the CSS entrance is off while it is set (art.css). Without a provider, or under reduced motion,
  // the CSS entrance runs as before.
  // biome-ignore lint/correctness/useExhaustiveDependencies: plays once per mount
  useLayoutEffect(() => {
    const host = ref.current;
    const svg = host?.querySelector('svg');
    if (!motion || !inflates || !host || !svg || prefersReducedMotion()) return;
    let live = true;
    host.setAttribute('data-inflate', 'pending');
    const end = () => live && host.setAttribute('data-inflate', 'done');
    void motion.inflate(svg, () => live && host.setAttribute('data-inflate', 'run')).then(end, end);
    return () => {
      live = false;
      motion.stop(svg);
      host.removeAttribute('data-inflate');
    };
  }, []);
  return <BuddyArt ref={ref} {...props} />;
}
