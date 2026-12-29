import type { z } from 'zod';
import type {
  PracticeProgress,
  PracticeProgressUpdate,
  PracticeRound,
} from '../../../shared/contracts/scan-practice.ts';
import { PracticeCodesSchema } from '../../../shared/contracts/scan-practice-codes.ts';
import { PracticeKitSchema } from '../../../shared/contracts/scan-practice-kit.ts';
import { TrainingProgressListSchema } from '../../../shared/contracts/scan-training-progress.ts';
import type { Call, ScanRequest } from '../api/scan-api-support.ts';

/**
 * The practice calls. `scan-practice.ts` fixes the bodies and rows but not the paths; these follow SK4's
 * routes: `GET /practice/progress` (this person's rows) and `POST /practice/progress` (one update).
 * Keep the paths here and nowhere else.
 */
export interface PracticeApi {
  getProgress(round?: PracticeRound, call?: Call): Promise<PracticeProgress[]>;
  sendUpdate(update: PracticeProgressUpdate, call?: Call): Promise<void>;
  /** The signed-in person's kit: digests and the salt, no codes. */
  syncKit(call?: Call): Promise<z.infer<typeof PracticeKitSchema>>;
  /** The codes for the No printout sheet. Memory only: the caller never stores them (`no-store`). */
  getKitCodes(call?: Call): Promise<z.infer<typeof PracticeCodesSchema>>;
}

export function practiceCalls(request: ScanRequest): PracticeApi {
  return {
    getProgress: (round, call) =>
      request(
        'GET',
        `/practice/progress${round ? `?round=${encodeURIComponent(round)}` : ''}`,
        TrainingProgressListSchema,
        undefined,
        call,
      ).then(({ items }) => items),
    sendUpdate: async (update, call) => {
      await request('POST', '/practice/progress', null, update, call);
    },
    syncKit: (call) => request('POST', '/practice-kit/sync', PracticeKitSchema, undefined, call),
    getKitCodes: (call) =>
      request('GET', '/practice-kit/codes', PracticeCodesSchema, undefined, {
        ...call,
        sensitive: true,
      }),
  };
}
