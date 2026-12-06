import { PERSONA_IDS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import type { PracticeSnapshot } from '../practice/store.ts';
import { createPracticeStore } from '../practice/store.ts';
import type { PracticeKit } from './kit.ts';

export const FIXTURE_KIT: PracticeKit = {
  codes: Object.fromEntries(PERSONA_IDS.map((id) => [id, `practice-${id}`])) as Partial<
    Record<PersonaId, string>
  >,
  reads: new Map(PERSONA_IDS.map((id) => [`practice-${id}`, id])),
  pages: { p1: 5, p2: 6, p3: 7 },
};

/** A running round (the scanner's unless `round` says otherwise) at 1-based step `n`, from the real store. */
export function snapshotAt(
  n: number,
  mode: 'test' | 'live' = 'test',
  round: 'scanner' | 'approval' = 'scanner',
): PracticeSnapshot {
  const store = createPracticeStore({
    sync: { send: async () => undefined },
    now: () => 1_000,
    mode,
    inKit: () => true,
  });
  store.startRun({ round, run: 'round' });
  for (let i = 1; i < n; i++) store.dispatch({ type: 'skip', now: 1_000 });
  return store.getSnapshot();
}
