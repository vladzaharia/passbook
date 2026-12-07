import type { CSSProperties, Ref } from 'react';
import { BrandMark } from './brand-mark.tsx';

/**
 * The Rule lockup as plain markup: no hooks, no motion, no stylesheet import. SSR pages and the SPA's
 * SurfaceLockup share it; the page needs wordmark.css (the SPA imports it, SSR inlines it).
 */
export function StaticSurfaceLockup({
  surface,
  mono = false,
  stack = false,
  nameClassName,
  hello,
  markRef,
  rootRef,
  motion,
  style,
}: {
  surface?: string | undefined;
  mono?: boolean;
  /** `true`: the mark above, centred. `'start'`: the mark left of both lines, the bar under the name's left edge. */
  stack?: boolean | 'start';
  nameClassName?: string;
  /** The SPA's SurfaceLockup adds these; SSR leaves them out. */
  hello?: boolean;
  markRef?: Ref<SVGSVGElement>;
  rootRef?: Ref<HTMLSpanElement>;
  motion?: string | undefined;
  style?: CSSProperties;
}) {
  const tag =
    surface === undefined ? null : (
      <>
        <span aria-hidden className="wl-lk-bar" />
        <span aria-hidden className="wl-lk-word">
          <span>{surface}</span>
        </span>
      </>
    );
  return (
    <span
      ref={rootRef}
      className="wl-lk"
      data-motion={motion}
      style={style}
      data-mono={mono || undefined}
      data-stack={stack === 'start' ? 'start' : stack || undefined}
    >
      <BrandMark ref={markRef} hello={hello} className={mono ? undefined : 'text-accent-fg'} />
      <span className={nameClassName ? `wl-lk-name ${nameClassName}` : 'wl-lk-name'}>PassBook</span>
      {tag && ' '}
      {stack && tag ? <span className="wl-lk-tag">{tag}</span> : tag}
    </span>
  );
}
