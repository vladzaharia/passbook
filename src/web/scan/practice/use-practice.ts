import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PracticeProgress, PracticeRound } from '../../../shared/contracts/scan-practice.ts';
import { logPracticeCode } from './log.ts';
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
// Sends queued updates again when the device is back online; ticks the idle timer every 5 s; follows the
// consumer's `mode`, `inKit`, `lastShiftAt`, `modulesOn` and `seen` (a new `seen` is a staff change and is
// reloaded); loads `progress` for Continue practice; ends the run when the screen unmounts or hides.
export function usePractice(
  deps: PracticeStoreDeps & {
    sync: ProgressSync;
    progress?: { load: () => Promise<readonly PracticeProgress[]>; round?: PracticeRound };
  },
) {
  const ref = useRef<PracticeStore | null>(null);
  ref.current ??= createPracticeStore(deps);
  const store = ref.current;
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const { sync, now, mode, inKit, lastShiftAt, modulesOn, seen, progress } = deps;
  useEffect(() => {
    store.setDeps({ now, mode, inKit, lastShiftAt, modulesOn });
  }, [store, now, mode, inKit, lastShiftAt, modulesOn]);
  useEffect(() => {
    store.setDeps({ seen });
    store.loadSeen().catch(() => logPracticeCode('scan.practice_seen_load_failed'));
  }, [store, seen]);
  useEffect(() => {
    if (!progress) return;
    let live = true;
    progress
      .load()
      .then((rows) => live && store.hydrate(rows, progress.round))
      .catch(() => logPracticeCode('scan.practice_progress_load_failed'));
    return () => {
      live = false;
    };
  }, [store, progress]);
  useEffect(() => {
    const online = () =>
      void sync.flush().catch(() => logPracticeCode('scan.practice_flush_failed'));
    const left = () => {
      if (document.visibilityState === 'hidden')
        store.dispatch({ type: 'interrupt', reason: 'left_screen' });
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', left);
    online();
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', left);
    };
  }, [sync, store]);
  // Only leaving the screen ends the run, not a new `sync`.
  useEffect(() => () => void store.dispatch({ type: 'interrupt', reason: 'left_screen' }), [store]);
  const running = snapshot.run.status === 'running';
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => store.dispatch({ type: 'tick', now: now() }), 5000);
    return () => clearInterval(id);
  }, [store, now, running]);
  return { snapshot, store };
}
