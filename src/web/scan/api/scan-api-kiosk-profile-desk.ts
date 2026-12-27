import type { z } from 'zod';
import {
  CardOnlyDisplaySchema,
  type CardOnlyInputSchema,
  CardOnlyNoticeSchema,
  CardOnlyOutcomeResultSchema,
  type CardOnlyOutcomeSchema,
  CardOnlyResultSchema,
  type CardOnlySaveSchema,
  type CardOnlyViewSchema,
} from '../../../shared/contracts/scan-card-only.ts';
import type {
  KioskDeskChallengeSchema,
  KioskDeskOpenSchema,
} from '../../../shared/contracts/scan-kiosk-profile-desk.ts';
import {
  DeskCancelledSchema,
  type DeskCancelSchema,
  DeskCaseSchema,
  DeskChallengeCancelledSchema,
  type DeskChallengeCancelSchema,
  DeskChallengeResultSchema,
  DeskResolveResultSchema,
  type DeskResolveSchema,
} from '../../../shared/contracts/scan-profile-desk.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

export function kioskProfileDeskCalls(request: ScanRequest) {
  return {
    kioskDeskChallenge: (body: z.infer<typeof KioskDeskChallengeSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/challenge', DeskChallengeResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskDeskOpen: (body: z.infer<typeof KioskDeskOpenSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/open', DeskCaseSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskDeskResolve: (body: z.infer<typeof DeskResolveSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/resolve', DeskResolveResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskDeskCancelChallenge: (body: z.infer<typeof DeskChallengeCancelSchema>, call?: Call) =>
      request(
        'POST',
        '/kiosk/staff/profile-desk/challenge/cancel',
        DeskChallengeCancelledSchema,
        body,
        { ...call, sensitive: true },
      ),
    kioskDeskCancel: (body: z.infer<typeof DeskCancelSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/cancel', DeskCancelledSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskCardPreview: (body: z.infer<typeof CardOnlyInputSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/card-only/preview', CardOnlyNoticeSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskCardSave: (body: z.infer<typeof CardOnlySaveSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/card-only/save', CardOnlyResultSchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskCardView: (body: z.infer<typeof CardOnlyViewSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/profile-desk/card-only/view', CardOnlyDisplaySchema, body, {
        ...call,
        sensitive: true,
      }),
    kioskCardOutcome: (body: z.infer<typeof CardOnlyOutcomeSchema>, call?: Call) =>
      request(
        'POST',
        '/kiosk/staff/profile-desk/card-only/outcome',
        CardOnlyOutcomeResultSchema,
        body,
        { ...call, sensitive: true },
      ),
  };
}
