import { createContext, type ReactNode, useContext, useEffect } from 'react';
import type { StepExit } from '../../../shared/staff-training/round-types.ts';
import type { PracticeStore } from '../practice/store.ts';
import type { CallAnswer } from '../practice/types.ts';

/** What the Desk tells the practice layer: a real action happened. Every method does nothing off a practice run. */
export interface DeskSignal {
  emit: (exit: StepExit) => void;
  answer: (answer: CallAnswer) => void;
  /** A note with text or a PIN dialog is open: the run waits, never interrupts. */
  busy: (key: string, on: boolean) => void;
}

export const NO_SIGNAL: DeskSignal = {
  emit: () => undefined,
  answer: () => undefined,
  busy: () => undefined,
};

export const DeskSignalContext = createContext<DeskSignal>(NO_SIGNAL);

export const useDeskSignal = (): DeskSignal => useContext(DeskSignalContext);

/** Holds the run while `on`: unsaved note text, an open PIN dialog. */
export function useDeskBusy(key: string, on: boolean): void {
  const { busy } = useDeskSignal();
  useEffect(() => {
    busy(key, on);
    return () => busy(key, false);
  }, [busy, key, on]);
}

/** What the Desk draws for practice: the coach and the idle offer. Both are null outside a Desk practice layer. */
export const DeskViewContext = createContext<{ coach: ReactNode; offer: ReactNode }>({
  coach: null,
  offer: null,
});

export function DeskPracticeProvider({
  practice,
  children,
}: {
  practice: { signal: DeskSignal; coach: ReactNode; offer: ReactNode };
  children: ReactNode;
}) {
  return (
    <DeskSignalContext.Provider value={practice.signal}>
      <DeskViewContext.Provider value={{ coach: practice.coach, offer: practice.offer }}>
        {children}
      </DeskViewContext.Provider>
    </DeskSignalContext.Provider>
  );
}

/**
 * The Desk's link to a practice store. `setBase` is the scanner machine's own busy (lookup or block);
 * the signal's keys (a note with text, a PIN dialog) add to it, and the store hears only the combined value.
 */
export function createDeskBridge(store: PracticeStore, now: () => number) {
  const keys = new Set<string>();
  let base = false;
  let sent = false;
  const sync = () => {
    const on = base || keys.size > 0;
    if (on === sent) return;
    sent = on;
    store.dispatch({ type: 'busy', on, now: now() });
  };
  const signal: DeskSignal = {
    emit: (exit) => store.dispatch({ type: 'exit', exit, now: now() }),
    answer: (answer) => store.dispatch({ type: 'answer', answer, now: now() }),
    busy: (key, on) => {
      if (on) keys.add(key);
      else keys.delete(key);
      sync();
    },
  };
  return {
    signal,
    setBase: (on: boolean) => {
      base = on;
      sync();
    },
  };
}
