import { z } from 'zod';

/**
 * What the admin lists show per person and per badge. Its own file so `scanners.ts` (loaded by pages
 * that never show a badge) does not pull in the onboarding schemas.
 */
export const BADGE_STATES = [
  'none',
  'invited',
  'claimed',
  'pin_set',
  'ready',
  'code_expired',
  'review',
] as const;
export const BadgeStateSchema = z.enum(BADGE_STATES);
