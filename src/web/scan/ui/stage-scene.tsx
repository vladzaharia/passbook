import { Buddy, type BuddyScene } from '../../ui/art/index.ts';

/** The buddy on a hosted card's top edge; loaded on demand. */
export default function StageScene({ scene = 'peek' }: { scene?: BuddyScene }) {
  return <Buddy size="lg" mood="happy" scene={scene} at="end" />;
}
