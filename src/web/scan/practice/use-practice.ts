import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createPracticeStore, type PracticeStore, type PracticeStoreDeps } from './store.ts';
import type { ProgressSync } from './sync.ts';

/**
 * Practice machine (staff training, SK8). Logic only; the coach screens (SK9 to SK11) consume it.
 *
 *   const { snapshot, store } = usePractice({ sync, now, mode, inKit, lastShiftAt, seen });
 *   store.startRun({ round: 'scanner', run: 'round', modulesOn });   // Test session only
 *   store.dispatch({ type: 'exit', exit: 'verdict', now })           // a real check passed: ticks a beat
 *   store.dispatch({ type: 'answer', answer: 'let_in', now })        // Your call
 *   store.scanned(code); store.verdictShown(code, verdict)          // door loop calls these on every read
 *
 * `snapshot` (PracticeSnapshot): `run` (status, steps, index, stepsDone, idle, endedBy), `step` (the def
 * from shared/staff-training/rounds), `stepNumber`/`stepCount`, `beats` (ticked or not), `turnLeft`
 * (Your turn), `available` (false on Live: "Practice needs a test scanner."), `continueAt` (Continue
 * practice on the Start card), `rusty`, `firstRealNote`.
 *
 * Rules kept here: a run starts only on a Test session and ends the moment the session is Live; a code
 * outside the kit ends it with the real verdict; leaving the screen, session end, Switch staff, Sign in
 * and a real approval request end it (`interrupt`), but wait while `busy` (a note or PIN dialog is open).
 * A Live scan never counts. Progress goes to the server as it happens, queued offline in `sync`.
 */
// Sends queued updates again when the device is back online; ticks the idle timer every 5 s.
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
