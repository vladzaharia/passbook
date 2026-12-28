import type { ScanApi } from '../api/scan-api.ts';
import type { InputClaims } from '../input/claim.ts';
import { beginProtectedTap, type SharedTap } from '../input/protected-tap.ts';
import type { ActBody } from '../machine/ports.ts';

export function visitTap(
  claims: InputClaims,
  api: Pick<ScanApi, 'presentationIntent' | 'reservePresentation' | 'presentationStatus'>,
  signal: AbortSignal,
  body?: ActBody,
  shared?: SharedTap,
) {
  return (review: { actionId: string; idempotencyKey: string }, ready: () => void) => {
    if (shared) return beginProtectedTap(claims, api, review, signal, ready, shared);
    const uid = body && 'tag' in body.input ? body.input.tag.uid : undefined;
    let sent = false;
    return beginProtectedTap(
      claims,
      {
        presentationIntent: api.presentationIntent,
        reservePresentation(request, signal) {
          // Only a continuity check. The Worker authenticates fresh SUN evidence.
          if (!uid || uid !== request.evidence.tag.uid)
            return Promise.reject(new Error('Card changed.'));
          sent = true;
          return api.reservePresentation(request, signal);
        },
        presentationStatus(key, signal) {
          if (!sent) return Promise.reject(new Error('No reservation.'));
          return api.presentationStatus(key, signal);
        },
      },
      review,
      signal,
      ready,
    );
  };
}
