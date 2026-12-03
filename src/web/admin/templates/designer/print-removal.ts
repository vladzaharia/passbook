import { useEffect, useMemo, useRef } from 'react';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';

/** The removal toast's Undo: it undoes the removal, and does nothing once another edit has come after it. */
export function useRemovalUndo(doc: DesignDoc, dispatch: (a: { type: 'undo' }) => void) {
  const live = useRef(doc);
  const armed = useRef(false);
  const after = useRef<DesignDoc | null>(null);
  useEffect(() => {
    live.current = doc;
    if (armed.current) {
      after.current = doc;
      armed.current = false;
    }
  }, [doc]);
  return useMemo(
    () => ({
      arm: () => {
        armed.current = true;
      },
      disarm: () => {
        armed.current = false;
      },
      undo: () => {
        if (after.current !== null && live.current === after.current) dispatch({ type: 'undo' });
      },
    }),
    [dispatch],
  );
}
