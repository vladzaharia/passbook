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

/** Under this much height above the keyboard, an open note form is given the whole region. */
export const KB_SHORT_PX = 300;

/**
 * Sets `--kb` (px) on the target: the height the on-screen keyboard covers. It is only padding,
 * so nothing on screen moves. The viewport meta and `overlaysContent` are left alone: with it off
 * Chromium resizes the visual viewport and may send no geometry, so both sources are read and the
 * larger one wins. `data-kb="short"` marks a region with the keyboard up and less than
 * `KB_SHORT_PX` left above it, where compact lets a record cover the field while its form has focus.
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
    let inset = 0;
    const mark = () => {
      const el = target.current;
      if (!el) return;
      if (inset > 0 && el.clientHeight - inset < KB_SHORT_PX) el.setAttribute('data-kb', 'short');
      else el.removeAttribute('data-kb');
    };
    const apply = () => {
      const px = Math.round(
        Math.max(vk?.boundingRect.height ?? 0, vv ? insetOf(window.innerHeight, vv) : 0),
      );
      inset = px;
      target.current?.style.setProperty('--kb', `${px}px`);
      mark();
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
    // The region itself can resize (a fold, a split): the same inset may become short.
    const watch =
      typeof ResizeObserver === 'undefined' || !target.current ? null : new ResizeObserver(mark);
    if (target.current) watch?.observe(target.current);
    vk?.addEventListener('geometrychange', apply);
    vv?.addEventListener('resize', onChange);
    vv?.addEventListener('scroll', onChange);
    return () => {
      vk?.removeEventListener('geometrychange', apply);
      vv?.removeEventListener('resize', onChange);
      vv?.removeEventListener('scroll', onChange);
      watch?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target]);
}
