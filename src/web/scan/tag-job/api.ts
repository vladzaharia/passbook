import type { z } from 'zod';
import {
  SCAN_TAG_DEVICE_ME_PATH,
  SCAN_TAG_JOB_CURRENT_PATH,
  ScanTagJobCurrentSchema,
  type ScanTagJobStart,
  ScanTagJobStartResponseSchema,
  scanTagJobCancelPath,
  scanTagJobShownPath,
  scanTagJobTagsPath,
  type TagDeviceReportSchema,
} from '../../../shared/contracts/nfc-tag-jobs.ts';
import {
  type TagWriteAbort,
  type TagWriteComplete,
  TagWriteDoneSchema,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import type { Call, ScanRequest } from '../api/scan-api-support.ts';

const writePath = (id: string, verb: 'complete' | 'abort') =>
  `/scan/tags/writes/${encodeURIComponent(id)}/${verb}`;

/** The device side of a Console tag job (design console-writes §1, §2). Build it with `createScanApi(...).request`. */
export function tagJobCalls(request: ScanRequest) {
  return {
    /** The device's authority for what to do now; a socket message only says to read it. */
    currentTagJob: (call?: Call) =>
      request('GET', SCAN_TAG_JOB_CURRENT_PATH, ScanTagJobCurrentSchema, undefined, call),
    /** The overlay is up: the job turns `active`. */
    shownTagJob: (id: string, call?: Call) =>
      request('POST', scanTagJobShownPath(id), null, {}, call),
    /** One tag for the job; the server takes the rest from the job. Never replayed on a 409. */
    startTagJobItem: (id: string, body: ScanTagJobStart, call?: Call) =>
      request('POST', scanTagJobTagsPath(id), ScanTagJobStartResponseSchema, body, {
        ...call,
        retry: false,
      }),
    completeTagWrite: (writeId: string, body: TagWriteComplete, call?: Call) =>
      request('POST', writePath(writeId, 'complete'), TagWriteDoneSchema, body, call),
    abortTagWrite: (writeId: string, body: TagWriteAbort, call?: Call) =>
      request('POST', writePath(writeId, 'abort'), null, body, call),
    /** The device cancels its own job. */
    cancelTagJob: (id: string, call?: Call) =>
      request('POST', scanTagJobCancelPath(id), null, {}, call),
    /** `404` from an older Worker: the caller ignores it (§2.2). */
    putTagDeviceCaps: (body: z.infer<typeof TagDeviceReportSchema>, call?: Call) =>
      request('PUT', SCAN_TAG_DEVICE_ME_PATH, null, body, call),
  };
}
export type TagJobApi = ReturnType<typeof tagJobCalls>;
