import { useCallback, useEffect, useRef } from 'react';
import { focusHeading, focusLost, focusPanel, settleFocus } from './workspace/focus.ts';

/**
 * After Undo the button that held focus leaves with the refresh. Touch settles once a frame on, as
 * it always did. Keys settles once, when that control has gone and focus went with it.
 */
export function useUndoFocus(touchRef: { current: boolean }) {
  const held = useRef<Element | null>(null);
  // Every commit: cheap, and the band's unmount is a commit.
  useEffect(() => {
    const el = held.current;
    if (!el) return;
    if (el.isConnected) {
      if (document.activeElement !== el) held.current = null;
      return;
    }
    held.current = null;
    if (focusLost()) settleFocus();
  });
  return useCallback(() => {
    if (touchRef.current) {
      requestAnimationFrame(() => {
        if (focusLost() && !focusHeading()) focusPanel();
      });
      return;
    }
    const active = document.activeElement;
    held.current = active && active !== document.body ? active : null;
  }, [touchRef]);
}
