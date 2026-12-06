import type { ComponentType } from 'react';
import { BrandLockup, BrandMark, BrandPill, type BrandProps } from './brand-mark.tsx';
import { type BrandMotionProps, useBrandMotion } from './use-brand-motion.ts';

/** A mark, lockup or pill that moves: `motion` with a `trigger`. Never on scanner, Lobby or Marquee screens. */
export type MotionBrandProps = BrandProps & BrandMotionProps;

const moving = (Still: ComponentType<BrandProps>, name: string) => {
  const Moving = (props: MotionBrandProps) => {
    const { motion, trigger, motionKey, hoverTarget, leaving, onMotionEnd, ...still } = props;
    const { ref } = useBrandMotion(props.brand.id, props);
    // display: contents keeps the still component's layout; the span only holds the motion state.
    return (
      <span ref={ref} className="contents">
        <Still {...still} />
      </span>
    );
  };
  Moving.displayName = name;
  return Moving;
};

export const MotionBrandMark = moving(BrandMark, 'MotionBrandMark');
export const MotionBrandLockup = moving(BrandLockup, 'MotionBrandLockup');
export const MotionBrandPill = moving(BrandPill, 'MotionBrandPill');
