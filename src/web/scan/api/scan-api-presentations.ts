import type { z } from 'zod';
import { ScanOutcomeSchema } from '../../../shared/contracts/scan.ts';
import {
  type PresentationIntentRequestSchema,
  PresentationIntentSchema,
  PresentationReceiptSchema,
  type PresentationRedeem,
  type PresentationRequest,
} from '../../../shared/contracts/scan-credentials.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import type { SharedPresentation } from '../../../shared/contracts/shared-sun-presentation.ts';
import type { ScanRequest } from './scan-api-support.ts';

// Every call uses the paired scanner, without background retries, admin scope or the ordinary read bus.
export function presentationCalls(request: ScanRequest) {
  const sensitive = (signal?: AbortSignal) => ({ sensitive: true, ...(signal ? { signal } : {}) });
  return {
    presentationIntent: (
      body: z.infer<typeof PresentationIntentRequestSchema>,
      signal?: AbortSignal,
    ) =>
      request('POST', '/presentations/intent', PresentationIntentSchema, body, sensitive(signal)),
    reserveSharedPresentation: (body: SharedPresentation, signal?: AbortSignal) =>
      request('POST', '/presentations/shared', PresentationReceiptSchema, body, sensitive(signal)),
    reservePresentation: (body: PresentationRequest, signal?: AbortSignal) =>
      request('POST', '/presentations', PresentationReceiptSchema, body, sensitive(signal)),
    presentationStatus: (idempotencyKey: string, signal?: AbortSignal) =>
      request(
        'POST',
        '/presentations/status',
        PresentationReceiptSchema,
        { idempotencyKey },
        sensitive(signal),
      ),
    cancelPresentation: (presentation: string, signal?: AbortSignal) =>
      request(
        'POST',
        '/presentations/cancel',
        PresentationReceiptSchema,
        { presentation },
        sensitive(signal),
      ),
    preflightPresentation: (
      presentation: string,
      operation: z.infer<typeof PresentationIntentRequestSchema>,
      signal?: AbortSignal,
    ) =>
      request(
        'POST',
        '/profile-checks',
        ProfilePreflightResultSchema,
        { ...operation, input: { presentation } },
        sensitive(signal),
      ),
    redeemPresentation: (body: PresentationRedeem, signal?: AbortSignal) =>
      request('POST', '/presentations/redeem', ScanOutcomeSchema, body, sensitive(signal)),
  };
}
