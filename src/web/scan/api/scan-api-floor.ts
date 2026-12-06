import type { z } from 'zod';
import { MemberPhotoSchema } from '../../../shared/contracts/check-in.ts';
import {
  ScanTagEnrollmentDoneSchema,
  ScanTagEnrollmentPendingSchema,
} from '../../../shared/contracts/nfc-tag-enrollments.ts';
import {
  ScanTagBindResultSchema,
  ScanTagInspectResponseSchema,
} from '../../../shared/contracts/nfc-tags.ts';
import {
  RollCallCurrentSchema,
  type RollCallMarksRequestSchema,
  RollCallMarksResponseSchema,
  RollCallSchema,
} from '../../../shared/contracts/scan-roll-call.ts';
import type { BindBody, TagRead } from '../assign/types.ts';
import { type MarkOutRequest, MarkOutResultSchema } from '../inside/inside-types.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** Tags, roll call, mark out and member photos: the floor's calls. */
export function floorCalls(request: ScanRequest) {
  return {
    tagInspect: (body: { tag: TagRead }, call?: Call) =>
      request('POST', '/tags/inspect', ScanTagInspectResponseSchema, body, call),
    tagBind: (body: BindBody, call?: Call) =>
      request('POST', '/tags/bind', ScanTagBindResultSchema, body, call),
    tagUndo: (bindingId: string, call?: Call) =>
      request('POST', `/tags/bindings/${encodeURIComponent(bindingId)}/undo`, null, {}, call),
    tagPending: (call?: Call) =>
      request('GET', '/tag-enrollments/pending', ScanTagEnrollmentPendingSchema, undefined, call),
    tagComplete: (id: string, body: { tag: TagRead }, call?: Call) =>
      request(
        'POST',
        `/tag-enrollments/${encodeURIComponent(id)}/complete`,
        ScanTagEnrollmentDoneSchema,
        body,
        call,
      ),
    tagDecline: (id: string, call?: Call) =>
      request('POST', `/tag-enrollments/${encodeURIComponent(id)}/decline`, null, {}, call),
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
    addPhoto: (passId: string, png: string, call?: Call) =>
      request(
        'POST',
        `/passes/${encodeURIComponent(passId)}/photo`,
        MemberPhotoSchema,
        { png, includeInPass: false },
        call,
      ),
  };
}
