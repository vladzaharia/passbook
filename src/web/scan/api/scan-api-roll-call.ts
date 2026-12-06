import type { z } from 'zod';
import {
  RollCallCurrentSchema,
  type RollCallMarksRequestSchema,
  RollCallMarksResponseSchema,
  RollCallSchema,
} from '../../../shared/contracts/scan-roll-call.ts';
import { type MarkOutRequest, MarkOutResultSchema } from '../inside/inside-types.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** The roll call, and marking a person out. */
export function rollCallCalls(request: ScanRequest) {
  return {
    rollCall: (call?: Call) => request('GET', '/roll-call', RollCallCurrentSchema, undefined, call),
    startRollCall: (call?: Call) => request('POST', '/roll-call', RollCallSchema, {}, call),
    rollCallMarks: (id: string, body: z.infer<typeof RollCallMarksRequestSchema>, call?: Call) =>
      request(
        'POST',
        `/roll-call/${encodeURIComponent(id)}/marks`,
        RollCallMarksResponseSchema,
        body,
        call,
      ),
    endRollCall: (id: string, call?: Call) =>
      request('POST', `/roll-call/${encodeURIComponent(id)}/end`, RollCallSchema, {}, call),
    markOut: (body: MarkOutRequest, call?: Call) =>
      request('POST', '/mark-out', MarkOutResultSchema, body, call),
  };
}
