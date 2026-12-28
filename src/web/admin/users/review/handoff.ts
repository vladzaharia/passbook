import { z } from 'zod';
import type { ReviewSubject } from '@/shared/contracts/person-corrections.ts';

const storageKey = 'passbook.review';
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const HandoffSchema = z.strictObject({
  adminId: id,
  userId: id,
  caseId: id,
  revision: z.number().int().nonnegative(),
  state: z.enum(['pending', 'disputed']),
  until: z.number().int().positive(),
});
export type ReviewHandoff = z.infer<typeof HandoffSchema>;
export const reviewHash = '#identity-review';
export const reviewPath = '/api/v1/users/profile-corrections';

// This reference is consumed on the next page load. Only the API can authorize the case.
export function openIdScanner(
  adminId: string,
  userId: string,
  request: NonNullable<ReviewSubject['request']>,
  go: (url: string) => void = (url) => window.location.assign(url),
): boolean {
  const now = Date.now();
  const until = Math.min(request.expiresAt, request.reviewUntil, now + 60_000);
  if (adminId === userId || until <= now || document.hidden || !navigator.onLine) return false;
  try {
    const { caseId, revision, state } = request;
    const ref = HandoffSchema.parse({ adminId, userId, caseId, revision, state, until });
    sessionStorage.setItem(storageKey, JSON.stringify(ref));
    go(`/scan${reviewHash}`);
    return true;
  } catch {
    // Manual review stays available if tab storage or navigation is disabled.
    return false;
  }
}

export function takeIdScan(): ReviewHandoff | null {
  try {
    const raw = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    if (
      !raw ||
      document.hidden ||
      !navigator.onLine ||
      window.top !== window ||
      'PassBookNative' in window
    )
      return null;
    const ref = HandoffSchema.parse(JSON.parse(raw));
    const now = Date.now();
    return ref.adminId !== ref.userId && ref.until > now && ref.until <= now + 60_000 ? ref : null;
  } catch {
    return null; // Invalid or unavailable references cannot open capture.
  }
}
