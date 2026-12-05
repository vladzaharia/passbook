import { Buddy, type BuddyScene, type WalletMood } from '../../ui/art/index.ts';

/** The buddy on a hosted card's top edge; loaded on demand. */
export default function StageScene({
  scene = 'peek',
  mood = 'happy',
}: {
  scene?: BuddyScene;
  mood?: WalletMood;
}) {
  return <Buddy size="lg" mood={mood} scene={scene} at="end" />;
}
