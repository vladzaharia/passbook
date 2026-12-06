import { createContext } from 'react';

/**
 * How a Buddy gets its Inflate entrance. Null where no provider is mounted (the scanner, SSR and
 * tests), so the Buddy stays out of the lazy motion chunk. The provider is ui/buddy-motion-provider.tsx.
 */
export interface BuddyMotion {
  /** Plays Inflate on the Buddy's svg; `onStart` fires once the first frame is posed. */
  inflate(svg: SVGSVGElement, onStart: () => void): Promise<void>;
  stop(svg: SVGSVGElement): void;
}

export const BuddyMotionContext = createContext<BuddyMotion | null>(null);
