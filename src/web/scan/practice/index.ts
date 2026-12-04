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
export { type PracticeApi, practiceCalls } from './api.ts';
export { canPractise, countsAsPractice } from './live-guard.ts';
export { currentStepDef, initialRun, reduce, resumePoint } from './machine.ts';
export { stepsFor } from './steps.ts';
export { createPracticeStore, type PracticeSnapshot, type PracticeStore } from './store.ts';
export { createProgressSync, isRetryable, type ProgressSync, type QueuedUpdate } from './sync.ts';
export { createSeenNotes, firstRealNote, rustyOffered, type SeenNote } from './triggers.ts';
export * from './types.ts';
export { usePractice } from './use-practice.ts';
