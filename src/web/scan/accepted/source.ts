import { useSyncExternalStore } from 'react';
import type { AcceptedPass } from './model.ts';

/**
 * Where the passes come from: the SK22 device feed (`GET /scan/accepted-passes`), mapped to one
 * `AcceptedPass` per template (its preview pass-view and the print designs it has). Never a real
 * holder. Until the feed lands the app has no source and every Accepted passes surface stays hidden.
 */
export interface AcceptedSource {
  load: (signal?: AbortSignal) => Promise<AcceptedPass[]>;
}

let current: AcceptedSource | null = null;
const listeners = new Set<() => void>();

/** The device API installs its source here; tests and the gallery install fixtures. Mounted surfaces follow. */
export function setAcceptedSource(source: AcceptedSource | null): void {
  if (current === source) return;
  current = source;
  for (const l of listeners) l();
}

export const getAcceptedSource = (): AcceptedSource | null => current;

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The installed source, re-read when one is installed later. */
export const useAcceptedSource = (): AcceptedSource | null =>
  useSyncExternalStore(subscribe, getAcceptedSource, getAcceptedSource);
