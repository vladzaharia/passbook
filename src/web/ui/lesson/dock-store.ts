import { useSyncExternalStore } from 'react';

/** What a page hook (`useLessonDock`) reads of the running lesson. */
export interface DockState {
  active: string | null;
  step: { n: number; of: number; title: string } | null;
}

const IDLE: DockState = { active: null, step: null };
let state = IDLE;
const listeners = new Set<() => void>();

/** The runtime publishes here, so a page's hook rerenders without the host rerendering. */
export function setDock(next: DockState): void {
  if (
    next.active === state.active &&
    next.step?.n === state.step?.n &&
    next.step?.of === state.step?.of &&
    next.step?.title === state.step?.title
  ) {
    return;
  }
  state = next.active === null ? IDLE : next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useDockState = (): DockState =>
  useSyncExternalStore(
    subscribe,
    () => state,
    () => IDLE,
  );
