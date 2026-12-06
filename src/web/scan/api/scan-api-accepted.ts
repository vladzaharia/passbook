import { AcceptedPassesSchema } from '../../../shared/contracts/scan-accepted.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** The templates this staff device accepts, drawn from sample data (never a holder or a live code). */
export function acceptedCalls(request: ScanRequest) {
  return {
    acceptedPasses: (call?: Call) =>
      request('GET', '/accepted-passes', AcceptedPassesSchema, undefined, call),
  };
}
