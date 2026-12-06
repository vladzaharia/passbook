import type { CSSProperties } from 'react';
import {
  LIVE_CODE_BADGE,
  LIVE_CODE_THUMBNAIL,
  liveCodeBadgeBoxes,
} from '../../passkit/art/live-code-geometry.ts';
import { liveCodeBox } from '../../passkit/art/placement.ts';
import { POSTER } from '../../passkit/art/schema.ts';
import type { LiveCodeView } from '../../shared/pass-view/index.ts';
import { LiveCodeLockup, LiveCodeMark } from '../ui/live-code-mark.tsx';

const pp = (n: number) => `calc(100cqw / ${POSTER.w} * ${n})`;
const u = (n: number) => `calc(var(--u) * ${n})`;

/** The lockup's box as CSS, from the compositor's own placement function. */
export function posterLockupStyle(mark: LiveCodeView): CSSProperties {
  const box = liveCodeBox(mark.placement);
  return {
    left: pp(box.x),
    top: pp(box.y),
    width: pp(box.w),
    height: pp(box.h),
    color: mark.ink,
  };
}

/** The lockup the compositor bakes into the poster art, at the compositor's own box. */
export function PosterLiveCode({ mark }: { mark: LiveCodeView }) {
  return (
    <span
      className="pc-lc-lockup"
      data-anchor={mark.placement.anchor}
      style={posterLockupStyle(mark)}
    >
      <LiveCodeLockup tone="mono" decorative size={liveCodeBox(mark.placement).h} />
    </span>
  );
}

/** The badge plate as CSS, from the compositor's own boxes. */
export function thumbBadgeStyle(mark: LiveCodeView): CSSProperties {
  const { plate } = liveCodeBadgeBoxes();
  return {
    right: u(LIVE_CODE_THUMBNAIL.w - (plate.x + plate.w)),
    bottom: u(LIVE_CODE_THUMBNAIL.h - (plate.y + plate.h)),
    width: u(plate.w),
    height: u(plate.h),
    borderRadius: u(LIVE_CODE_BADGE.radius),
    background: LIVE_CODE_BADGE.fill,
    color: mark.badgeInk,
  };
}

/** The Tick badge the compositor bakes into the legacy thumbnail's bottom-right corner. */
export function ThumbLiveCode({ mark }: { mark: LiveCodeView }) {
  return (
    <span className="pc-lc-badge" style={thumbBadgeStyle(mark)}>
      <LiveCodeMark tone="mono" decorative size={LIVE_CODE_BADGE.mark} />
    </span>
  );
}
