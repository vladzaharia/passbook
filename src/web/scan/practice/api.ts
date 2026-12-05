import { z } from 'zod';
import {
  PracticeProgressSchema,
  type PracticeProgressUpdate,
  type PracticeRound,
} from '../../../shared/contracts/scan-practice.ts';
import type { Call, ScanRequest } from '../api/scan-api-support.ts';

/**
 * The practice calls. `scan-practice.ts` fixes the bodies and rows but not the paths; these follow SK4's
 * routes: `GET /practice/progress` (this person's rows) and `POST /practice/progress` (one update).
 * Keep the paths here and nowhere else.
 */
export interface PracticeApi {
  getProgress(round?: PracticeRound, call?: Call): Promise<z.infer<typeof ProgressList>>;
  sendUpdate(update: PracticeProgressUpdate, call?: Call): Promise<void>;
}

const ProgressList = z.array(PracticeProgressSchema);

export function practiceCalls(request: ScanRequest): PracticeApi {
  return {
    getProgress: (round, call) =>
      request(
        'GET',
        `/practice/progress${round ? `?round=${encodeURIComponent(round)}` : ''}`,
        ProgressList,
        undefined,
        call,
      ),
    sendUpdate: async (update, call) => {
      await request('POST', '/practice/progress', null, update, call);
    },
  };
}
