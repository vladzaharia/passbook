import { type RefObject, useEffect, useRef } from 'react';

interface VirtualKeyboardLike extends EventTarget {
  boundingRect: { height: number };
}

/** What the layout viewport has lost below the visual one: Safari pans with offsetTop, so it counts. */
export const insetOf = (
  innerHeight: number,
  vv: { height: number; offsetTop: number; scale?: number },
): number =>
  // Pinch-zoom shrinks the visual viewport too; that is not a keyboard.
  Math.abs((vv.scale ?? 1) - 1) > 0.01 ? 0 : Math.max(0, innerHeight - vv.height - vv.offsetTop);

/**
 * Sets `--kb` (px) on the target: the height the on-screen keyboard covers. It is only padding,
 * so nothing on screen moves. The viewport meta and `overlaysContent` are left alone: with it off
 * Chromium resizes the visual viewport and may send no geometry, so both sources are read and the
 * larger one wins.
 */
export function useKeyboardInset(
  target: RefObject<HTMLElement | null>,
  onInset?: (px: number) => void,
): void {
  const notify = useRef(onInset);
  notify.current = onInset;
  useEffect(() => {
    const vk = (navigator as Navigator & { virtualKeyboard?: VirtualKeyboardLike }).virtualKeyboard;
    const vv = window.visualViewport;
    const apply = () => {
      const px = Math.round(
        Math.max(vk?.boundingRect.height ?? 0, vv ? insetOf(window.innerHeight, vv) : 0),
      );
      target.current?.style.setProperty('--kb', `${px}px`);
      notify.current?.(px);
    };
    let frame = 0;
    const onChange = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        apply();
      });
    };
    if (!vk && !vv) {
      apply();
      return;
    }
    vk?.addEventListener('geometrychange', apply);
    vv?.addEventListener('resize', onChange);
    vv?.addEventListener('scroll', onChange);
    return () => {
      vk?.removeEventListener('geometrychange', apply);
      vv?.removeEventListener('resize', onChange);
      vv?.removeEventListener('scroll', onChange);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target]);
}
