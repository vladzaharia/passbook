import type { z } from 'zod';
import { ScanHelpRaiseResponseSchema } from '../../../shared/contracts/scan-help.ts';
import {
  ProfileReferralCancelledSchema,
  type ProfileReferralCancelSchema,
  type ProfileReferralExchangeSchema,
  ProfileReferralMintResultSchema,
  type ProfileReferralMintSchema,
} from '../../../shared/contracts/scan-profile-referral.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';
export function profileReferralCalls(request: ScanRequest) {
  return {
    prepareProfileReferral: (
      attemptId: string,
      body: z.infer<typeof ProfileReferralMintSchema>,
      call?: Call,
    ) =>
      request(
        'POST',
        `/profile-checks/${encodeURIComponent(attemptId)}/referral`,
        ProfileReferralMintResultSchema,
        body,
        { ...call, sensitive: true },
      ),
    exchangeProfileReferral: (body: z.infer<typeof ProfileReferralExchangeSchema>, call?: Call) =>
      request('POST', '/profile-referrals/exchange', ScanHelpRaiseResponseSchema, body, {
        ...call,
        sensitive: true,
      }),
    cancelProfileReferral: (body: z.infer<typeof ProfileReferralCancelSchema>, call?: Call) =>
      request('POST', '/profile-referrals/cancel', ProfileReferralCancelledSchema, body, {
        ...call,
        sensitive: true,
      }),
  };
}
