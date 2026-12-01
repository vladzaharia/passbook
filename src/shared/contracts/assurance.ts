import { z } from 'zod';

/** Assurance ladder (badge sign-in D6). Low to top; the server derives it, no client states one. */
export const ASSURANCE_LEVELS = ['low', 'medium', 'high', 'top'] as const;
export const AssuranceLevelSchema = z.enum(ASSURANCE_LEVELS);
export type AssuranceLevel = z.infer<typeof AssuranceLevelSchema>;

export const levelRank = (level: AssuranceLevel): number => ASSURANCE_LEVELS.indexOf(level);
export const maxLevel = (a: AssuranceLevel, b: AssuranceLevel): AssuranceLevel =>
  levelRank(a) >= levelRank(b) ? a : b;
/** `level` is at or above `minimum`. */
export const meets = (level: AssuranceLevel, minimum: AssuranceLevel): boolean =>
  levelRank(level) >= levelRank(minimum);

/** What the server verified. `printed` is a print code; `staff-pin` and `polaris` are not badges. */
export const ASSURANCE_FACTORS = [
  'static',
  'printed',
  'rolling',
  'basic-nfc',
  'secure-nfc',
  'staff-pin',
  'polaris',
] as const;
export const AssuranceFactorSchema = z.enum(ASSURANCE_FACTORS);
export type AssuranceFactor = z.infer<typeof AssuranceFactorSchema>;

/** The badge factors: a pass or tag read. The portal live code (channel `W`) is none of them. */
export const BADGE_FACTORS = ['static', 'printed', 'rolling', 'basic-nfc', 'secure-nfc'] as const;
export const BadgeFactorSchema = z.enum(BADGE_FACTORS);
export type BadgeFactor = z.infer<typeof BadgeFactorSchema>;

/** A badge on its own, by factor. */
export const BADGE_LEVEL: Record<BadgeFactor, AssuranceLevel> = {
  static: 'low',
  printed: 'low',
  'basic-nfc': 'low',
  rolling: 'medium',
  'secure-nfc': 'medium',
};

/** The staff PIN alone: High while badges are off, Medium once an org turns them on. */
export const staffPinLevel = (badgesEnabled: boolean): AssuranceLevel =>
  badgesEnabled ? 'medium' : 'high';

export type LevelFacts = {
  factor: AssuranceFactor;
  /** The personal PIN followed the badge. */
  personalPin?: boolean;
  /** The staff PIN followed the badge (a badge with no personal PIN set). */
  staffPin?: boolean;
  badgesEnabled: boolean;
  /** The Polaris ID session's `amr` carries `phr`. */
  passkey?: boolean;
};

/**
 * The level of what the server verified. Polaris ID is `top` only with a passkey, else `high`.
 * Badge + personal PIN is `high`; badge + staff PIN is max(badge, staff PIN level).
 */
export function levelOf(f: LevelFacts): AssuranceLevel {
  if (f.factor === 'polaris') return f.passkey ? 'top' : 'high';
  if (f.factor === 'staff-pin') return staffPinLevel(f.badgesEnabled);
  const base = BADGE_LEVEL[f.factor];
  if (f.personalPin) return 'high';
  if (f.staffPin) return maxLevel(base, staffPinLevel(f.badgesEnabled));
  return base;
}

/** Actions that carry a minimum level. */
export const ASSURANCE_ACTIONS = ['signIn', 'approve', 'networkedApprove', 'access'] as const;
export const AssuranceActionSchema = z.enum(ASSURANCE_ACTIONS);
export type AssuranceAction = z.infer<typeof AssuranceActionSchema>;

/** Org defaults (review C1): signing in and approving ask Medium, never a photographed Low. */
export const DEFAULT_MINIMUMS: Record<AssuranceAction, AssuranceLevel> = {
  signIn: 'medium',
  approve: 'medium',
  networkedApprove: 'medium',
  access: 'low',
};
/** Setting key per action: a networked approval is held to `approve`. */
export const MINIMUM_SETTING: Record<AssuranceAction, string> = {
  signIn: 'scan.levels.signIn',
  approve: 'scan.levels.approve',
  networkedApprove: 'scan.levels.approve',
  access: 'scan.levels.access',
};

export const AccessMinimumSchema = z.enum(['low', 'medium']);
/** `scan.overrideFactor`: `dynamic` needs a rolling code or Secure NFC. */
export const OverrideFactorSchema = z.enum(['any', 'dynamic']);

/** Effective minimum: a session setup may raise the org's, never lower it. */
export const effectiveMinimum = (org: AssuranceLevel, session?: AssuranceLevel): AssuranceLevel =>
  session ? maxLevel(org, session) : org;

/**
 * Settings that need a fresh Polaris ID step-up: `always` both ways, `lowering` only when the
 * new value is below the old. Enforcement is the settings service's.
 */
export const POLICY_STEP_UP: Record<string, 'always' | 'lowering'> = {
  'scan.badges.enabled': 'always',
  'scan.levels.signIn': 'lowering',
  'scan.levels.approve': 'lowering',
  'scan.levels.access': 'lowering',
};
export const needsStepUp = (key: string, from: AssuranceLevel, to: AssuranceLevel): boolean => {
  const rule = POLICY_STEP_UP[key];
  return rule === 'always' || (rule === 'lowering' && levelRank(to) < levelRank(from));
};

/** `scan.overrideBudgetPerHour`: in-person overrides one Manager may approve an hour. */
export const OVERRIDE_BUDGET = { min: 1, max: 60, default: 20 } as const;
export const OverrideBudgetSchema = z
  .number()
  .int()
  .min(OVERRIDE_BUDGET.min)
  .max(OVERRIDE_BUDGET.max);

/** The credential chips on a scan result: what was verified, never what a client said. */
export const ScanCredentialSchema = z.strictObject({
  factor: AssuranceFactorSchema,
  /** A PIN followed the badge. */
  pin: z.boolean(),
  level: AssuranceLevelSchema,
});
export type ScanCredential = z.infer<typeof ScanCredentialSchema>;

/** The org's minimums as the session shows them. */
export const SessionLevelsSchema = z.object({
  signIn: AssuranceLevelSchema,
  approve: AssuranceLevelSchema,
  access: AccessMinimumSchema,
});
/** `staff` on the session: how the person signed in and what they hold now. */
export const StaffAssuranceSchema = z.object({
  level: AssuranceLevelSchema,
  via: ScanCredentialSchema.pick({ factor: true, pin: true }),
  /** Raised by a step-up; absent when none is live. */
  stepLevel: AssuranceLevelSchema.optional(),
});
