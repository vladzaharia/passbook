import { type RefObject, useEffect, useState } from 'react';

/** Width below which six plan columns and the feature column no longer fit. */
export const NARROW_PX = 760;

/** True while the element is narrower than `limit`; follows resizes. */
export function useNarrow(ref: RefObject<HTMLElement | null>, limit = NARROW_PX): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = (width: number) => setNarrow(width > 0 && width < limit);
    read(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry) read(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, limit]);
  return narrow;
}
