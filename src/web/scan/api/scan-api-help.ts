import type { z } from 'zod';
import { OkSchema } from '../../../shared/contracts/common.ts';
import {
  ScanApprovalReceiptsSchema,
  type ScanDeviceNotMeSchema,
} from '../../../shared/contracts/scan-badges.ts';
import {
  ScanHelpDetailSchema,
  ScanHelpListSchema,
  ScanHelpRaiseResponseSchema,
  type ScanHelpRaiseSchema,
  ScanHelpRequestSchema,
  type ScanHelpResolveSchema,
} from '../../../shared/contracts/scan-help.ts';
import {
  type ScanHelpNoteRequestSchema,
  ScanHelpNoteSchema,
} from '../../../shared/contracts/scan-help-notes.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

const path = (id: string, verb?: string) =>
  `/help/${encodeURIComponent(id)}${verb ? `/${verb}` : ''}`;

/** Requests and approvals between devices (SDA §10.1). */
export function helpCalls(request: ScanRequest) {
  return {
    raiseHelp: (body: z.infer<typeof ScanHelpRaiseSchema>, call?: Call) =>
      request('POST', '/help', ScanHelpRaiseResponseSchema, body, call),
    listHelp: (query: { open?: boolean; mine?: boolean } = {}, call?: Call) => {
      const qs = new URLSearchParams();
      if (query.open !== undefined) qs.set('open', query.open ? '1' : '0');
      if (query.mine !== undefined) qs.set('mine', query.mine ? '1' : '0');
      return request(
        'GET',
        `/help${qs.size > 0 ? `?${qs}` : ''}`,
        ScanHelpListSchema,
        undefined,
        call,
      );
    },
    helpDetail: (id: string, call?: Call) =>
      request('GET', path(id), ScanHelpDetailSchema, undefined, call),
    claimHelp: (id: string, version: number, call?: Call) =>
      request('POST', path(id, 'claim'), ScanHelpRequestSchema, { version }, call),
    releaseHelp: (id: string, call?: Call) =>
      request('POST', path(id, 'release'), ScanHelpRequestSchema, {}, call),
    resolveHelp: (id: string, body: z.infer<typeof ScanHelpResolveSchema>, call?: Call) =>
      request('POST', path(id, 'resolve'), ScanHelpRequestSchema, body, call),
    cancelHelp: (id: string, call?: Call) =>
      request('POST', path(id, 'cancel'), ScanHelpRequestSchema, {}, call),
    addHelpNote: (id: string, body: z.infer<typeof ScanHelpNoteRequestSchema>, call?: Call) =>
      request('POST', path(id, 'notes'), ScanHelpNoteSchema, body, call),
    /** The approvals this person's badge gave in the last 24 h (the receipts). */
    approvalReceipts: (call?: Call) =>
      request('GET', '/approvals/receipts', ScanApprovalReceiptsSchema, undefined, call),
    /** "Not me" on a receipt: the personal PIN, sent once and never replayed. */
    approvalNotMe: (id: string, body: z.infer<typeof ScanDeviceNotMeSchema>, call?: Call) =>
      request('POST', `/approvals/${encodeURIComponent(id)}/not-me`, OkSchema, body, {
        ...call,
        sensitive: true,
      }),
  };
}
