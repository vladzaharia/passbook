import { type RefObject, useEffect, useState } from 'react';

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The first match of `selector` inside `stage`, in the stage's own pixels (so scaled content measures true). */
export function useBox(stage: RefObject<HTMLElement | null>, selector: string): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    const root = stage.current;
    if (!root) return;
    const measure = () => {
      const target = root.querySelector(selector);
      if (!target) return setBox(null);
      const t = target.getBoundingClientRect();
      const o = root.getBoundingClientRect();
      const next = { x: t.left - o.left, y: t.top - o.top, w: t.width, h: t.height };
      setBox((prev) =>
        prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h
          ? prev
          : next,
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    for (const child of Array.from(root.children)) watch.observe(child);
    return () => watch.disconnect();
  }, [stage, selector]);
  return box;
}
