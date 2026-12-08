import { useEffect } from 'react';
import { LESSON_META } from '../../../generated/tour-index.ts';
import { REHEARSAL_COPY } from '../../../shared/copy/rehearsal.ts';
import { ApiError } from '../../lib/errors.ts';
import { onModeChange } from '../../lib/mode.ts';
import { toast } from '../toaster.tsx';

const refusals = new Set<() => void>();

/** A progress write the server refused because the lesson is Test-only: tells the running lesson to stop. */
export function noteRefusedOutsideTest(err: unknown): boolean {
  if (!(err instanceof ApiError) || err.code !== 'PRACTICE_TEST_ONLY') return false;
  for (const l of refusals) l();
  return true;
}

const isTestOnly = (id: string | null) =>
  LESSON_META.some((l) => l.id === id && 'testOnly' in l && l.testOnly);

/** Ends a Test-only lesson when the mode leaves Test or the server refuses its progress. */
export function useStopTestOnlyLesson(active: string | null, stop: () => void): void {
  useEffect(() => {
    if (!isTestOnly(active)) return;
    const end = () => {
      toast.info(REHEARSAL_COPY.testOnlyStopped);
      stop();
    };
    refusals.add(end);
    const off = onModeChange((mode) => mode !== 'test' && end());
    return () => {
      refusals.delete(end);
      off();
    };
  }, [active, stop]);
}
