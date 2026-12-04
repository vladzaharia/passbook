import type { z } from 'zod';
import type { MyBadgeSchema } from '@/shared/contracts/scan-badges.ts';
import { BADGE_WIZARD_COPY as COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { resolveOrgTimeZone } from '@/shared/time-zone.ts';
import { ApiError } from '../../lib/errors.ts';
import { formatTime } from '../../lib/format.ts';

export type MyBadge = z.infer<typeof MyBadgeSchema>;

export const STEP_IDS = ['badge', 'code', 'pin', 'wallet', 'app', 'done'] as const;
export type StepId = (typeof STEP_IDS)[number];

/** The first unmet step. A code already in hand skips its own step; a staff-disabled badge stays on the first. */
export function resumeStep(badge: MyBadge, hasCode: boolean): StepId {
  if (!badge.active) return 'badge';
  switch (badge.onboarding?.next ?? 'pin') {
    case 'claim':
      return 'badge';
    case 'pin':
      return hasCode ? 'pin' : 'code';
    case 'wallet':
      return 'wallet';
    case 'done':
      return 'done';
  }
}

/** The step after this one, jumping over what the badge has already done. */
export function stepAfter(id: StepId, badge: MyBadge, hasCode: boolean): StepId {
  if (id === 'badge') return resumeStep(badge, hasCode);
  const at = STEP_IDS.indexOf(id);
  return STEP_IDS[Math.min(at + 1, STEP_IDS.length - 1)] ?? 'done';
}

export const isClaimPending = (b: MyBadge) => b.onboarding?.next === 'claim';
export const isFinished = (b: MyBadge) => b.active && b.onboarding?.next === 'done';
/** The badges the home card and the rows offer to finish: active, Live, not done. */
export const needsSetup = (b: MyBadge) => b.active && b.mode !== 'test' && !isFinished(b);

/** The setup route for a badge: never a code, never a fragment. */
export function setupUrl(origin: string, badgeId: string): string {
  const url = new URL('/account/badges/setup', origin);
  url.searchParams.set('badge', badgeId);
  return url.toString();
}

export interface PinFailure {
  line: string;
  /** The step that fixes it. */
  step: StepId;
}

/**
 * A refused PIN write, as one line and the step to go back to. Times show in the org's zone;
 * `/me/badges` carries none yet, so an unknown zone is America/Los_Angeles.
 */
export function pinFailure(
  error: unknown,
  now: number = Date.now(),
  timeZone?: string | null,
): PinFailure {
  const e = error instanceof ApiError ? error : null;
  switch (e?.code) {
    case 'SETUP_CODE_INVALID':
      return { line: BADGE_SETUP_COPY.codeInvalid, step: 'code' };
    case 'SETUP_CODE_EXPIRED':
      return { line: BADGE_SETUP_COPY.codeExpired, step: 'code' };
    case 'PIN_LOCKED': {
      const until = now + (e.retryAfter ?? 60) * 1000;
      return {
        line: BADGE_SETUP_COPY.pinLocked.replace(
          '{time}',
          formatTime(until, resolveOrgTimeZone(timeZone)),
        ),
        step: 'pin',
      };
    }
    case 'PIN_WEAK':
      return { line: SCAN_BADGE_COPY.pinWeak, step: 'pin' };
    case 'BADGE_CHANGED':
    case 'BADGE_NOT_FOUND':
      return { line: COPY.badgeChanged, step: 'badge' };
    default:
      return { line: COPY.pinFailed, step: 'pin' };
  }
}

/** Back: over the steps a badge does not need (the PIN once set, the code with none in hand). */
export function stepBefore(id: StepId, badge: MyBadge, hasCode: boolean): StepId | null {
  switch (id) {
    case 'badge':
      return null;
    case 'code':
      return 'badge';
    case 'pin':
      return hasCode ? 'code' : 'badge';
    case 'wallet':
      return badge.pinSet ? 'badge' : 'pin';
    case 'app':
      return 'wallet';
    case 'done':
      return 'app';
  }
}
