import type { z } from 'zod';
import {
  type BadgePinSchema,
  type BadgeSignInSchema,
  OverrideChallengeSchema,
  type OverrideConfirmSchema,
  OverrideGrantSchema,
  type OverrideStartSchema,
  type StaffStepUpSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { ScanSessionReadSchema } from '../../../shared/contracts/scan-session-read.ts';
import { ScanApiError } from './errors.ts';
import type { Call, ScanRequest } from './scan-api-support.ts';

/** 401 `BADGE_PIN_REQUIRED`: the read is good and a PIN is next. No name rides with it. */
export class BadgePinRequired extends ScanApiError {
  readonly challenge: string;
  readonly expiresAt: number;
  constructor(challenge: string, expiresAt: number) {
    super({ status: 401, code: 'BADGE_PIN_REQUIRED', detail: 'PIN required.' });
    this.challenge = challenge;
    this.expiresAt = expiresAt;
  }
}

const encode = encodeURIComponent;

/**
 * Sign in, step-up and override by badge (design §7). Every call carries a read or a PIN, so each is
 * `sensitive`: sent once, never replayed, and the body is not named in any error. They send only what
 * the contract defines: no kind, factor or level.
 */
export function badgeSend(request: ScanRequest) {
  return async function send<S extends z.ZodType>(
    path: string,
    schema: S,
    body: unknown,
    call: Call = {},
  ): Promise<z.infer<S>> {
    let seen: unknown;
    try {
      return await request('POST', path, schema, body, {
        ...call,
        sensitive: true,
        errorBody: (data) => {
          seen = data;
        },
      });
    } catch (e) {
      const d = seen as { challenge?: unknown; expiresAt?: unknown } | undefined;
      if (
        e instanceof ScanApiError &&
        e.code === 'BADGE_PIN_REQUIRED' &&
        typeof d?.challenge === 'string' &&
        typeof d.expiresAt === 'number'
      )
        throw new BadgePinRequired(d.challenge, d.expiresAt);
      throw e;
    } finally {
      seen = undefined;
    }
  };
}

export function badgeCalls(request: ScanRequest) {
  const send = badgeSend(request);
  return {
    badgeSignIn: (body: z.infer<typeof BadgeSignInSchema>, call?: Call) =>
      send('/staff/badge', ScanSessionReadSchema, body, call),
    badgePin: (body: z.infer<typeof BadgePinSchema>, call?: Call) =>
      send('/staff/badge/pin', ScanSessionReadSchema, body, call),
    staffStepUp: (body: z.infer<typeof StaffStepUpSchema>, call?: Call) =>
      send('/staff/step-up', ScanSessionReadSchema, body, call),
    overrideStart: (body: z.infer<typeof OverrideStartSchema>, call?: Call) =>
      send('/approvals/override', OverrideChallengeSchema, body, call),
    overrideConfirm: (
      challenge: string,
      body: z.infer<typeof OverrideConfirmSchema>,
      call?: Call,
    ) => send(`/approvals/override/${encode(challenge)}`, OverrideGrantSchema, body, call),
  };
}
