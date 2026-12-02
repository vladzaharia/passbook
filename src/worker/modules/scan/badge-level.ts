import {
  type AssuranceAction,
  type AssuranceFactor,
  type AssuranceLevel,
  BADGE_FACTORS,
  type BadgeFactor,
  effectiveMinimum,
  levelOf,
  meets,
  type PinKind,
  type ScanCredential,
} from '../../../shared/contracts/assurance.ts';
import type { BadgePolicy } from '../../../shared/contracts/scan-badges.ts';

/** The part of the org's badge policy a level needs. The caller reads it uncached (D7, review H3). */
export type BadgeLevelPolicy = Pick<BadgePolicy, 'enabled' | 'levels'>;

/** What the server verified now: never a level or kind a client named (D4, D6). */
export interface VerifiedCredential {
  factor: AssuranceFactor;
  /** The PIN that followed: `personal` raises a badge to High; `staff` gives max(badge, staff PIN). */
  pin: PinKind;
  /** A Polaris ID session whose `amr` carries `phr`. */
  passkey?: boolean;
}

export const isBadgeFactor = (factor: AssuranceFactor): factor is BadgeFactor =>
  (BADGE_FACTORS as readonly AssuranceFactor[]).includes(factor);

/**
 * The level of a verified credential under the org's switch (the D6 ladder plus the 2026-12-01 table):
 * static, printed and Basic NFC are Low; rolling and Secure NFC Medium; a badge with the personal PIN
 * High; a badge with the staff PIN max(badge, staff PIN); the staff PIN alone Medium while badges are on
 * and High while they are off; Polaris ID Top with a passkey, else High.
 */
export const credentialLevel = (
  credential: VerifiedCredential,
  policy: Pick<BadgeLevelPolicy, 'enabled'>,
): AssuranceLevel =>
  levelOf({
    factor: credential.factor,
    pin: credential.pin,
    badgesEnabled: policy.enabled,
    passkey: credential.passkey === true,
  });

/** The credential chip a result shows: what was verified and the level it earned. */
export const scanCredentialOf = (
  credential: VerifiedCredential,
  policy: Pick<BadgeLevelPolicy, 'enabled'>,
): ScanCredential => ({
  factor: credential.factor,
  pin: credential.pin === 'none' ? null : credential.pin,
  level: credentialLevel(credential, policy),
});

/** The org's minimum for an action, raised (never lowered) by a session setup. A networked approval is held to `approve`. */
export function minimumFor(
  action: AssuranceAction,
  policy: Pick<BadgeLevelPolicy, 'levels'>,
  session?: AssuranceLevel,
): AssuranceLevel {
  const org = action === 'networkedApprove' ? policy.levels.approve : policy.levels[action];
  return effectiveMinimum(org, session);
}

export type LevelCheck =
  | { ok: true; level: AssuranceLevel }
  | { ok: false; required: AssuranceLevel; have: AssuranceLevel };

/** Whether a verified credential meets the action's minimum; the miss says both levels, for `APPROVAL_LEVEL`. */
export function checkLevel(
  credential: VerifiedCredential,
  action: AssuranceAction,
  policy: BadgeLevelPolicy,
  session?: AssuranceLevel,
): LevelCheck {
  const have = credentialLevel(credential, policy);
  const required = minimumFor(action, policy, session);
  return meets(have, required) ? { ok: true, level: have } : { ok: false, required, have };
}

/**
 * What a badge read alone needs to reach an action's minimum: `none` when the badge meets it, `personal`
 * when only the personal PIN lifts it and one is set (BL5's `BADGE_PIN_REQUIRED`), null when nothing the
 * person holds can (a Top minimum, no personal PIN, or badges off). Not a level: after a PIN, BL5 works out
 * the level with `checkLevel` from the PIN kind it verified. The staff PIN never lifts a badge above the
 * staff PIN's own level, so it is never asked.
 */
export function pinNeeded(
  factor: BadgeFactor,
  action: AssuranceAction,
  policy: BadgeLevelPolicy,
  hasPersonalPin: boolean,
  session?: AssuranceLevel,
): 'none' | 'personal' | null {
  if (!policy.enabled) return null;
  if (checkLevel({ factor, pin: 'none' }, action, policy, session).ok) return 'none';
  if (hasPersonalPin && checkLevel({ factor, pin: 'personal' }, action, policy, session).ok)
    return 'personal';
  return null;
}
