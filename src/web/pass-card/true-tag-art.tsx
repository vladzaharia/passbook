import { type CSSProperties, createElement } from 'react';
import { WALLET_MARK_NODES } from '../../generated/brand-marks/wallet-nodes.ts';
import { LIVE_CODE_THUMBNAIL } from '../../passkit/art/live-code-geometry.ts';
import { POSTER } from '../../passkit/art/schema.ts';
import { TRUE_TAG_BADGE } from '../../passkit/art/true-tag-geometry.ts';
import type { LiveCodeNode } from '../../shared/live-code-mark-paint.ts';
import type { TrueTagView } from '../../shared/pass-view/index.ts';

const pp = (n: number) => `calc(100cqw / ${POSTER.w} * ${n})`;
const u = (n: number) => `calc(var(--u) * ${n})`;

const node = (n: LiveCodeNode, key: number): React.ReactElement =>
  createElement(n.tag, { key, ...n.a }, ...(n.kids ?? []).map(node));

/** The generated mark nodes, the shape the compositor draws; paint is `currentColor`. */
function Mark() {
  return (
    <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" aria-hidden="true">
      {WALLET_MARK_NODES.truetag.map(node)}
    </svg>
  );
}

/** The mark's box as CSS, from the compositor's own box. */
export function posterTrueTagStyle(mark: TrueTagView): CSSProperties {
  const { x, y, w, h } = mark.box;
  return {
    position: 'absolute',
    zIndex: 0,
    display: 'block',
    lineHeight: 0,
    pointerEvents: 'none',
    left: pp(x),
    top: pp(y),
    width: pp(w),
    height: pp(h),
    color: mark.ink,
  };
}

/** The mark the compositor bakes into the poster art, beside the LiveCode lockup. */
export function PosterTrueTag({ mark }: { mark: TrueTagView }) {
  return (
    <span className="pc-tt-lockup" style={posterTrueTagStyle(mark)}>
      <Mark />
    </span>
  );
}

/** The plate as CSS, from the compositor's own boxes (from the thumbnail's bottom-left corner). */
export function thumbTrueTagStyle(mark: TrueTagView): CSSProperties {
  const { x, y, w, h } = mark.box;
  return {
    position: 'absolute',
    display: 'grid',
    placeItems: 'center',
    pointerEvents: 'none',
    left: u(x),
    bottom: u(LIVE_CODE_THUMBNAIL.h - (y + h)),
    width: u(w),
    height: u(h),
    borderRadius: u(TRUE_TAG_BADGE.radius),
    background: mark.plate,
    color: mark.ink,
  };
}

/** The badge the compositor bakes into the legacy thumbnail's bottom-left corner. */
export function ThumbTrueTag({ mark }: { mark: TrueTagView }) {
  return (
    <span className="pc-tt-badge" style={thumbTrueTagStyle(mark)}>
      <span
        style={{ display: 'block', width: u(TRUE_TAG_BADGE.mark), height: u(TRUE_TAG_BADGE.mark) }}
      >
        <Mark />
      </span>
    </span>
  );
}
