import { z } from 'zod';
import { TimestampSchema } from './common.ts';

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
  badgesEnabled === false ? 'high' : 'medium';

/** Which PIN followed the badge: the personal PIN, or the staff PIN when none is set. */
export const PIN_KINDS = ['none', 'personal', 'staff'] as const;
export type PinKind = (typeof PIN_KINDS)[number];

export type LevelFacts = {
  factor: AssuranceFactor;
  pin: PinKind;
  badgesEnabled: boolean;
  /** The Polaris ID session's `amr` carries `phr`. */
  passkey?: boolean;
};

/**
 * The level of what the server verified. Polaris ID is `top` only with a passkey, else `high`.
 * Badge + personal PIN is `high`; badge + staff PIN is max(badge, staff PIN level). While badges
 * are off the server refuses badge presentations, so a badge factor then returns its own level.
 * An unknown factor throws: a level is never guessed.
 */
export function levelOf(f: LevelFacts): AssuranceLevel {
  switch (f.factor) {
    case 'polaris':
      return f.passkey ? 'top' : 'high';
    case 'staff-pin':
      return staffPinLevel(f.badgesEnabled);
    case 'static':
    case 'printed':
    case 'rolling':
    case 'basic-nfc':
    case 'secure-nfc': {
      const base = BADGE_LEVEL[f.factor];
      if (f.badgesEnabled === false) return base;
      if (f.pin === 'personal') return 'high';
      if (f.pin === 'staff') return maxLevel(base, staffPinLevel(f.badgesEnabled));
      return base;
    }
    default:
      throw new Error(`Unknown assurance factor: ${String(f.factor)}`);
  }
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
export const MINIMUM_SETTING = {
  signIn: 'scan.levels.signIn',
  approve: 'scan.levels.approve',
  networkedApprove: 'scan.levels.approve',
  access: 'scan.levels.access',
} as const satisfies Record<AssuranceAction, `scan.levels.${string}`>;

export const AccessMinimumSchema = z.enum(['low', 'medium']);
/** `scan.overrideFactor`: `dynamic` needs a rolling code or Secure NFC. */
export const OverrideFactorSchema = z.enum(['any', 'dynamic']);

/** Effective minimum: a session setup may raise the org's, never lower it. */
export const effectiveMinimum = (org: AssuranceLevel, session?: AssuranceLevel): AssuranceLevel =>
  session ? maxLevel(org, session) : org;

function lowered(from: unknown, to: unknown): boolean {
  const a = AssuranceLevelSchema.safeParse(from);
  const b = AssuranceLevelSchema.safeParse(to);
  return a.success && b.success && levelRank(b.data) < levelRank(a.data);
}
/**
 * Settings that need a fresh Polaris ID step-up, one comparator per key: true when `from` to `to`
 * weakens the policy (the badge switch counts both ways). Tightening needs none. Enforcement is
 * the settings service's.
 */
export const POLICY_STEP_UP: Record<string, (from: unknown, to: unknown) => boolean> = {
  'scan.badges.enabled': (from, to) => from !== to,
  'scan.levels.signIn': lowered,
  'scan.levels.approve': lowered,
  'scan.levels.access': lowered,
  'scan.overrideFactor': (from, to) => from === 'dynamic' && to === 'any',
  'scan.overrideBudgetPerHour': (from, to) =>
    typeof from === 'number' && typeof to === 'number' && to > from,
};
export const needsStepUp = (key: string, from: unknown, to: unknown): boolean =>
  POLICY_STEP_UP[key]?.(from, to) ?? false;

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
  /** Which PIN followed the badge, null when none. The chip shows "+ PIN" for `personal` only. */
  pin: z.enum(['personal', 'staff']).nullable(),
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
  /** When the live step-up lapses unless a gesture touches it; absent when none is live. */
  stepUntil: TimestampSchema.optional(),
});
