import { useSyncExternalStore } from 'react';

/**
 * What the input bar shares with the lazy hardware sheet: whether a reader is paired (the sheet's
 * enumeration decides) and whether the sheet is open. A store, so the bar needs none of the sheet's code.
 */
interface ReaderState {
  paired: boolean;
  open: boolean;
}

let state: ReaderState = { paired: false, open: false };
const listeners = new Set<() => void>();

function set(next: Partial<ReaderState>) {
  const merged = { ...state, ...next };
  if (merged.paired === state.paired && merged.open === state.open) return;
  state = merged;
  for (const fn of listeners) fn();
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export const setReaderPaired = (paired: boolean) => set({ paired });
export const setReaderSheet = (open: boolean) => set({ open });
export const resetReaderStore = () => {
  state = { paired: false, open: false };
  for (const fn of listeners) fn();
};

export const useReaderPaired = () =>
  useSyncExternalStore(
    subscribe,
    () => state.paired,
    () => false,
  );
export const useReaderSheet = () =>
  useSyncExternalStore(
    subscribe,
    () => state.open,
    () => false,
  );
