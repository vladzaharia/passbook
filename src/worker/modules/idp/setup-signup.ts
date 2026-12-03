import { AppError } from '../../platform/errors.ts';
import { idpReasonOf } from './errors.ts';
import type { IdpRpc, SignupCtx, SignupResult } from './types.ts';

/** Reasons that are the owner's to fix in Polaris ID: the step is reported and skipped. */
const OWNER_REASONS = ['signup_needs_mail', 'signup_needs_email_policy', 'signup_default_groups'];

/** The binding cannot or will not change the sign-up settings: a stable code, never its text. */
const SIGNUP_REFUSALS = ['config_layout', 'config_ui_disabled', 'users_unreadable'];

export const unverifiedError = (n: number, cause?: unknown) =>
  new AppError(
    'IDP_SETUP_UNVERIFIED',
    409,
    `${n} accounts must verify their email before they can sign in. Confirm, then run setup again.`,
    // The count rides in `used`: the page shows it in the confirm.
    { used: n, ...(cause === undefined ? {} : { cause }) },
  );

/**
 * Asks the binding to set the sign-up policy. `owner` means a precondition is the owner's to change in Polaris ID;
 * an unconfirmed lockout and a refused layout become stable AppErrors. Everything else is the binding's own error.
 */
export async function ensureSignup(
  rpc: IdpRpc,
  ctx: SignupCtx,
): Promise<SignupResult | { owner: string }> {
  try {
    return await rpc.ensureSignupSettings(ctx);
  } catch (error) {
    const reason = idpReasonOf(error);
    if (reason && OWNER_REASONS.includes(reason)) return { owner: reason };
    if (reason?.startsWith('unverified_users:'))
      throw unverifiedError(Number(reason.split(':')[1]), error);
    if (reason && SIGNUP_REFUSALS.includes(reason))
      throw new AppError(
        'IDP_SETUP_SIGNUP',
        409,
        'Polaris ID will not take the sign-up settings.',
        {
          cause: error,
        },
      );
    throw error;
  }
}
