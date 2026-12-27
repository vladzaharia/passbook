import type { z } from 'zod';
import {
  DeskCancelledSchema,
  type DeskCancelSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  type DeskChallengeCancelSchema,
  DeskChallengeResultSchema,
  type DeskChallengeSchema,
  type DeskOpenSchema,
  DeskReceiptResultSchema,
  type DeskReceiptSchema,
  type DeskResetCancelSchema,
  DeskResetOutcomeResultSchema,
  type DeskResetOutcomeSchema,
  DeskResetTargetResultSchema,
  type DeskResetTargetSchema,
  type DeskResetViewSchema,
  DeskResolveResultSchema,
  type DeskResolveSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

export function profileDeskCalls(request: ScanRequest) {
  return {
    bindProfileResetTarget: (body: z.infer<typeof DeskResetTargetSchema>, call?: Call) =>
      request('POST', '/profile-desk/reset-target', DeskResetTargetResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    cancelProfileReset: (body: z.infer<typeof DeskResetCancelSchema>, call?: Call) =>
      request('POST', '/profile-desk/reset-cancel', DeskChallengeCancelledSchema, body, {
        ...call,
        sensitive: true,
      }),
    openProfileReset: (body: z.infer<typeof DeskResetViewSchema>, call?: Call) =>
      request('POST', '/profile-desk/reset-view', StaffProfileViewSchema, body, {
        ...call,
        sensitive: true,
      }),
    recordProfileReset: (body: z.infer<typeof DeskResetOutcomeSchema>, call?: Call) =>
      request('POST', '/profile-desk/reset-outcome', DeskResetOutcomeResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    createProfileDeskChallenge: (body: z.infer<typeof DeskChallengeSchema>, call?: Call) =>
      request('POST', '/profile-desk/challenge', DeskChallengeResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    cancelProfileDeskChallenge: (body: z.infer<typeof DeskChallengeCancelSchema>, call?: Call) =>
      request('POST', '/profile-desk/challenge/cancel', DeskChallengeCancelledSchema, body, {
        ...call,
        sensitive: true,
      }),
    openProfileDesk: (body: z.infer<typeof DeskOpenSchema>, call?: Call) =>
      request('POST', '/profile-desk/open', DeskCaseSchema, body, { ...call, sensitive: true }),
    cancelProfileDesk: (body: z.infer<typeof DeskCancelSchema>, call?: Call) =>
      request('POST', '/profile-desk/cancel', DeskCancelledSchema, body, {
        ...call,
        sensitive: true,
      }),
    resolveProfileDesk: (body: z.infer<typeof DeskResolveSchema>, call?: Call) =>
      request('POST', '/profile-desk/resolve', DeskResolveResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    profileDeskReceipt: (body: z.infer<typeof DeskReceiptSchema>, call?: Call) =>
      request('POST', '/profile-desk/receipt', DeskReceiptResultSchema, body, {
        ...call,
        sensitive: true,
      }),
  };
}
