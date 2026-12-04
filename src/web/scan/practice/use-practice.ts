import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPracticeStore, type PracticeStore, type PracticeStoreDeps } from './store.ts';
import type { ProgressSync } from './sync.ts';

/** The practice store for the coach screens; sends queued updates again when the device is back online. */
export function usePractice(deps: PracticeStoreDeps & { sync: ProgressSync }) {
  const ref = useRef<PracticeStore | null>(null);
  ref.current ??= createPracticeStore(deps);
  const store = ref.current;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const { sync } = deps;
  useEffect(() => {
    const online = () => void sync.flush();
    window.addEventListener('online', online);
    void sync.flush();
    return () => window.removeEventListener('online', online);
  }, [sync]);
  useEffect(() => {
    const id = setInterval(() => store.dispatch({ type: 'tick', now: deps.now() }), 5000);
    return () => clearInterval(id);
  }, [store, deps.now]);
  return { snapshot, store };
}
