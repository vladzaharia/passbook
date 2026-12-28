import type { z } from 'zod';
import {
  KioskProfileAttemptActionResultSchema,
  type KioskProfileAttemptActionSchema,
} from '../../../shared/contracts/scan-kiosk-profile-attempt.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

export function kioskProfileAttemptCalls(request: ScanRequest) {
  return {
    kioskProfileAttemptAction: (
      body: z.infer<typeof KioskProfileAttemptActionSchema>,
      call?: Call,
    ) =>
      request(
        'POST',
        '/kiosk/staff/profile-attempt/action',
        KioskProfileAttemptActionResultSchema,
        body,
        { ...call, sensitive: true },
      ),
  };
}
