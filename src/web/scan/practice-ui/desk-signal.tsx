import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import type { StepAction, StepExit } from '../../../shared/staff-training/round-types.ts';
import type { PracticeStore } from '../practice/store.ts';
import type { CallAnswer } from '../practice/types.ts';
import type { DeskInput } from './desk-copy.ts';
import { type PracticeKit, personaOf } from './kit.ts';

/** What the Desk tells the practice layer: a real action happened. Every method does nothing off a practice run. */
export interface DeskSignal {
  /** `from` names the action that raised the exit; the run counts it only when that is the step's next beat. */
  emit: (exit: StepExit, from?: StepAction) => void;
  /** The call on a Problems row. Only the practice row's pass (Avery) counts; any other row records nothing here. */
  answer: (answer: CallAnswer, passId: string | null) => void;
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

/** What the Desk draws for practice: the coach (worded for the input mode), the idle offer and the replay entry. */
export interface DeskView {
  coach: (mode: DeskInput) => ReactNode;
  offer: ReactNode;
  /** Opens the practice intro again, from the `?` sheet. Null outside a Desk practice layer. */
  replay: (() => void) | null;
}

export const DeskViewContext = createContext<DeskView>({
  coach: () => null,
  offer: null,
  replay: null,
});

export function DeskPracticeProvider({
  practice,
  children,
}: {
  practice: {
    signal: DeskSignal;
    coachFor: DeskView['coach'];
    offer: ReactNode;
    replay: (() => void) | null;
  };
  children: ReactNode;
}) {
  const { coachFor: coach, offer, replay } = practice;
  const view = useMemo(() => ({ coach, offer, replay }), [coach, offer, replay]);
  return (
    <DeskSignalContext.Provider value={practice.signal}>
      <DeskViewContext.Provider value={view}>{children}</DeskViewContext.Provider>
    </DeskSignalContext.Provider>
  );
}

/**
 * The Desk's link to a practice store. `setBase` is the scanner machine's own busy (lookup or block);
 * the signal's keys (a note with text, a PIN dialog) add to it, and the store hears only the combined value.
 */
export function createDeskBridge(
  store: PracticeStore,
  now: () => number,
  kit: () => PracticeKit | null = () => null,
) {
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
    emit: (exit, from) => {
      if (from) {
        const next = store.getSnapshot().beats.find((b) => !b.done);
        if (next?.action !== from) return;
      }
      store.dispatch({ type: 'exit', exit, now: now() });
    },
    answer: (answer, passId) => {
      // The call is about Avery. A real Problems row, or another practice pass, records nothing.
      if (personaOf(kit(), passId) === 'p9') store.dispatch({ type: 'answer', answer, now: now() });
    },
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
