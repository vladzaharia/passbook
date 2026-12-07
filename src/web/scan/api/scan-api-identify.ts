import type { z } from 'zod';
import {
  type PassNoteSyncRequestSchema,
  PassNoteSyncResultSchema,
} from '../../../shared/contracts/scan-history.ts';
import {
  IdentifyResultSchema,
  type ScanIdentifyRequestSchema,
} from '../../../shared/contracts/scan-identify.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** Look up (identify) and the offline person-note sync. Identify is read-only: it never admits. */
export function identifyCalls(request: ScanRequest) {
  return {
    identify: (body: z.infer<typeof ScanIdentifyRequestSchema>, call?: Call) =>
      request('POST', '/identify', IdentifyResultSchema, body, call),
    syncNotes: (body: z.infer<typeof PassNoteSyncRequestSchema>, call?: Call) =>
      request('POST', '/notes/sync', PassNoteSyncResultSchema, body, call),
  };
}
