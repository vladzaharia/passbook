import { type RefObject, useEffect, useRef } from 'react';

interface VirtualKeyboardLike extends EventTarget {
  boundingRect: { height: number };
}

/** What the layout viewport has lost below the visual one: Safari pans with offsetTop, so it counts. */
export const insetOf = (innerHeight: number, vv: { height: number; offsetTop: number }): number =>
  Math.max(0, innerHeight - vv.height - vv.offsetTop);

/**
 * Sets `--kb` (px) on the target: the height the on-screen keyboard covers. It is only padding,
 * so nothing on screen moves. The viewport meta and `overlaysContent` are left alone.
 */
export function useKeyboardInset(
  target: RefObject<HTMLElement | null>,
  onInset?: (px: number) => void,
): void {
  const notify = useRef(onInset);
  notify.current = onInset;
  useEffect(() => {
    const apply = (px: number) => {
      target.current?.style.setProperty('--kb', `${px}px`);
      notify.current?.(px);
    };
    const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard;
    if (vk) {
      const onGeometry = () => apply(Math.round(vk.boundingRect.height));
      vk.addEventListener('geometrychange', onGeometry);
      return () => vk.removeEventListener('geometrychange', onGeometry);
    }
    const vv = window.visualViewport;
    if (!vv) {
      apply(0);
      return;
    }
    let frame = 0;
    const onChange = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        apply(Math.round(insetOf(window.innerHeight, vv)));
      });
    };
    vv.addEventListener('resize', onChange);
    vv.addEventListener('scroll', onChange);
    return () => {
      vv.removeEventListener('resize', onChange);
      vv.removeEventListener('scroll', onChange);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target]);
}
