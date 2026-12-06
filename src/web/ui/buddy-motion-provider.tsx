import { type ReactNode, useMemo } from 'react';
import { type BuddyMotion, BuddyMotionContext } from './art/buddy-motion-context.ts';
import { loadBrandMotion, loadedBrandMotion } from './use-brand-motion.ts';

/** Gives every Buddy under it the Inflate entrance from the lazy chunk. Mounted by main.tsx only. */
export function BuddyMotionProvider({ children }: { children: ReactNode }) {
  const value = useMemo<BuddyMotion>(
    () => ({
      async inflate(svg, onStart) {
        const m = loadedBrandMotion() ?? (await loadBrandMotion());
        if (!m || !svg.isConnected) return;
        await m.playBuddy(svg, 'in', onStart);
      },
      stop(svg) {
        loadedBrandMotion()?.stopBrandMotion(svg);
      },
    }),
    [],
  );
  return <BuddyMotionContext value={value}>{children}</BuddyMotionContext>;
}
