import {
  ScanTagEnrollmentDoneSchema,
  ScanTagEnrollmentPendingSchema,
} from '../../../shared/contracts/nfc-tag-enrollments.ts';
import {
  ScanTagBindResultSchema,
  ScanTagInspectResponseSchema,
} from '../../../shared/contracts/nfc-tags.ts';
import type { BindBody, TagRead } from '../assign/types.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** The tag calls: inspect, bind, undo, and an admin's pending enrollment. */
export function tagCalls(request: ScanRequest) {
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
  };
}
