import type { CSSProperties, ReactNode, RefObject } from 'react';

export const PHONE_W = 390;
export const PHONE_H = 720;

interface Props {
  scale: number;
  stage: RefObject<HTMLDivElement | null>;
  children: ReactNode;
  /** Draws over the scaled phone, at real pixels. */
  overlay?: ReactNode;
}

/** A phone at `scale`: the layout box shrinks with it, the content is drawn natural and scaled. */
export function Phone({ scale, stage, children, overlay }: Props) {
  return (
    <div
      ref={stage}
      className="pf-stage"
      style={{ width: PHONE_W * scale, height: PHONE_H * scale } as CSSProperties}
    >
      <div
        className="pf-phone"
        style={{ width: PHONE_W, height: PHONE_H, transform: `scale(${scale})` }}
      >
        <span className="pf-island" aria-hidden="true" />
        <div className="pf-screen">{children}</div>
      </div>
      {overlay}
    </div>
  );
}
