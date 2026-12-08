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
  TagJobKeyingSchema,
  type TagJobKeyingStart,
  type TagJobProgramResult,
  type TagJobProgramStart,
} from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import {
  TagProgramReauthedSchema,
  TagProgramResultAnswerSchema,
  TagProgramStartedSchema,
  TagProgramStepSchema,
} from '../../../shared/contracts/nfc-tag-programs.ts';
import {
  type TagWriteAbort,
  type TagWriteComplete,
  TagWriteDoneSchema,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import type { Call, ScanRequest } from '../api/scan-api-support.ts';

/** The scan client prefixes `/api/v1/scan` itself; the contracts' paths carry a leading `/scan`. */
export function scanApiPath(contractPath: string): string {
  if (!contractPath.startsWith('/scan/'))
    throw new Error(`not a scan contract path: ${contractPath}`);
  return contractPath.slice('/scan'.length);
}

const writePath = (id: string, verb: 'complete' | 'abort') =>
  `/tags/writes/${encodeURIComponent(id)}/${verb}`;

const programPath = (id: string, verb = 'abort') =>
  `/tag-programs/${encodeURIComponent(id)}/${verb}`;

/** A program step is never replayed on a 409: it spends the tag's challenge. */
const once = (call?: Call) => ({ ...call, retry: false as const });

/** One open item of a job: a write (`/tags/writes`) or a program session (`/tag-programs`). */
export interface ItemSession {
  kind: 'write' | 'program';
  id: string;
}
export type AbortReason = 'moved' | 'cancelled' | 'failed' | 'timeout';
const PROGRAM_WHY = {
  moved: 'lost',
  cancelled: 'cancelled',
  failed: 'lost',
  timeout: 'timeout',
} as const;

/** The device side of a Console tag job (design console-writes §1, §2). Build it with `createScanApi(...).request`. */
export function tagJobCalls(request: ScanRequest) {
  const abortTagWrite = (writeId: string, body: TagWriteAbort, call?: Call) =>
    request('POST', writePath(writeId, 'abort'), null, body, call);
  return {
    /** The device's authority for what to do now; a socket message only says to read it. */
    currentTagJob: (call?: Call) =>
      request(
        'GET',
        scanApiPath(SCAN_TAG_JOB_CURRENT_PATH),
        ScanTagJobCurrentSchema,
        undefined,
        call,
      ),
    /** The overlay is up: the job turns `active`. */
    shownTagJob: (id: string, call?: Call) =>
      request('POST', scanApiPath(scanTagJobShownPath(id)), null, {}, call),
    /** One tag for the job; the server takes the rest from the job. Never replayed on a 409; resent once on a network failure. */
    startTagJobItem: async (id: string, body: ScanTagJobStart, call?: Call) => {
      const send = () =>
        request('POST', scanApiPath(scanTagJobTagsPath(id)), ScanTagJobStartResponseSchema, body, {
          ...call,
          retry: false,
        });
      try {
        return await send();
      } catch (error) {
        // One resend, same body and idem, only when the answer never came; never on an HTTP error. A resent start is marked `resent` and may lack `previousPasswords`.
        if ((error as { status?: unknown }).status !== 0) throw error;
        return { ...(await send()), resent: true as const };
      }
    },
    completeTagWrite: (writeId: string, body: TagWriteComplete, call?: Call) =>
      request('POST', writePath(writeId, 'complete'), TagWriteDoneSchema, body, call),
    abortTagWrite,
    /** Ends a program session (rekey, key); `responses` are the card's replies the relay still holds. */
    abortTagProgram: (
      id: string,
      body: { responses: string[]; why: 'lost' | 'cancelled' | 'timeout' },
      call?: Call,
    ) => request('POST', programPath(id), null, body, call),
    /** Aborts whichever route owns the session. A write has no `timeout`: it ends as `failed`. */
    abortItem: (
      session: ItemSession,
      reason: AbortReason,
      o: { code?: TagWriteAbort['code']; responses?: string[] } = {},
      call?: Call,
    ) =>
      session.kind === 'write'
        ? abortTagWrite(
            session.id,
            {
              reason: reason === 'timeout' ? 'failed' : reason,
              ...(o.code ? { code: o.code } : {}),
            },
            call,
          )
        : request(
            'POST',
            programPath(session.id),
            null,
            { responses: o.responses ?? [], why: PROGRAM_WHY[reason] },
            call,
          ),
    /** A `key` job, step 2: the tag's own answers. A repeat for the same tag returns the open keying (resume). */
    startTagJobKeying: (jobId: string, body: TagJobKeyingStart, call?: Call) =>
      request(
        'POST',
        `/tag-jobs/${encodeURIComponent(jobId)}/keyings`,
        TagJobKeyingSchema,
        body,
        once(call),
      ),
    /** Starts the program; the answer carries auth part 2. */
    startTagProgram: (body: TagJobProgramStart, call?: Call) =>
      request('POST', '/tag-programs', TagProgramStartedSchema, body, once(call)),
    tagProgramAuth: (id: string, responses: string[], call?: Call) =>
      request('POST', programPath(id, 'auth'), TagProgramStepSchema, { responses }, once(call)),
    tagProgramProbe: (id: string, responses: string[], call?: Call) =>
      request('POST', programPath(id, 'probe'), TagProgramStepSchema, { responses }, once(call)),
    tagProgramReauth: (id: string, responses: string[], call?: Call) =>
      request(
        'POST',
        programPath(id, 'reauth'),
        TagProgramReauthedSchema,
        { responses },
        once(call),
      ),
    /** A `key` job's end: `jobId` is required, the server takes the bind from the job. */
    tagProgramResult: (id: string, body: TagJobProgramResult, call?: Call) =>
      request('POST', programPath(id, 'result'), TagProgramResultAnswerSchema, body, once(call)),
    /** The device cancels its own job. */
    cancelTagJob: (id: string, call?: Call) =>
      request('POST', scanApiPath(scanTagJobCancelPath(id)), null, {}, call),
    /** `404` from an older Worker: the caller ignores it (§2.2). */
    putTagDeviceCaps: (body: z.infer<typeof TagDeviceReportSchema>, call?: Call) =>
      request('PUT', scanApiPath(SCAN_TAG_DEVICE_ME_PATH), null, body, call),
  };
}
export type TagJobApi = ReturnType<typeof tagJobCalls>;
