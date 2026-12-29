import { z } from 'zod';
import { IdSchema, PlainLineSchema } from './common.ts';

export const PassCheckSchema = z.strictObject({
  policyId: IdSchema,
  policyVersion: z.number().int().positive(),
  required: z.boolean(),
  askAt: z.enum(['when_added', 'first_scan']),
});
export const ProfileAttachmentSchema = z.strictObject({
  check: PassCheckSchema,
  expectedPolicyEpoch: z.number().int().nonnegative(),
  expectedOwnerGeneration: z.number().int().positive(),
});
export type ProfileAttachment = z.infer<typeof ProfileAttachmentSchema>;
export const PassChecksSchema = z
  .array(PassCheckSchema)
  .max(16)
  .refine(
    (checks) => new Set(checks.map((check) => check.policyId)).size === checks.length,
    'A policy can appear only once.',
  );
export const ProfileAttachmentStateSchema = z.strictObject({
  expectedPolicyEpoch: z.number().int().nonnegative(),
  expectedOwnerGeneration: z.number().int().positive(),
  policies: PassChecksSchema,
});
export const PassQuestionSchema = PassCheckSchema.extend({
  requestId: IdSchema,
  state: z.enum(['upcoming', 'pending', 'approved', 'declined', 'withdrawn', 'used', 'expired']),
  next: z.enum(['review', 'desk', 'manage', 'details', 'none']),
});

const output = z.enum([
  'full_name',
  'age_threshold',
  'age_range',
  'age',
  'birth_date',
  'email',
  'city',
  'address',
  'portrait',
]);
const terms = {
  policyId: IdSchema,
  version: z.number().int().positive(),
  familyId: IdSchema,
  recipientId: IdSchema,
  recipient: PlainLineSchema(80),
  audienceId: IdSchema,
  audience: PlainLineSchema(80),
  action: z.literal('check_in'),
  beneficiary: z.enum(['pass_beneficiary', 'beneficiary_slot']),
  assurance: z.enum(['self', 'endpoint', 'verified']),
  use: z.enum(['once', 'ongoing']),
  channel: z.enum(['staff_view', 'email_delivery']),
  durationSeconds: z.number().int().positive().max(31_536_000),
  ageThreshold: z.number().int().min(0).max(120).optional(),
  datePolicy: z
    .strictObject({
      ruleId: IdSchema,
      version: z.number().int().positive(),
      timeZone: PlainLineSchema(80),
      jurisdiction: PlainLineSchema(80),
    })
    .optional(),
  necessity: PlainLineSchema(240).optional(),
  history: z.enum([
    'none',
    'permitted_names',
    'permitted_portraits',
    'permitted_names_and_portraits',
  ]),
  retention: PlainLineSchema(240),
  updates: z.enum(['reauthorize', 'follow_updates']),
  alternative: PlainLineSchema(240).optional(),
  cardOnly: z
    .strictObject({
      maxDurationSeconds: z.number().int().positive().max(86400),
      notAfter: z.number().int().positive().safe(),
    })
    .optional(),
  deskSkip: z
    .discriminatedUnion('allowed', [
      z.strictObject({ allowed: z.literal(false) }),
      z.strictObject({
        allowed: z.literal(true),
        maxDurationSeconds: z.number().int().positive().max(86400),
        notAfter: z.number().int().positive().safe(),
      }),
    ])
    .optional(),
  allowedAskAt: z
    .array(z.enum(['when_added', 'first_scan']))
    .min(1)
    .max(2),
};

export const ProfileSharingPolicySchema = z
  .discriminatedUnion('purpose', [
    z.strictObject({
      ...terms,
      purpose: z.literal('day_pass_eligibility'),
      outputs: z.array(output).min(1).max(9),
      allowedRequired: z.array(z.boolean()).min(1).max(2),
    }),
    z.strictObject({
      ...terms,
      purpose: z.literal('visit_receipt'),
      outputs: z.tuple([z.literal('email')]),
      allowedRequired: z.tuple([z.literal(false)]),
    }),
  ])
  .superRefine((policy, ctx) => {
    const issue = (message: string, path: string) =>
      ctx.addIssue({ code: 'custom', message, path: [path] });
    if (new Set(policy.outputs).size !== policy.outputs.length)
      issue('Outputs must be unique.', 'outputs');
    if (new Set(policy.allowedAskAt).size !== policy.allowedAskAt.length)
      issue('Timing choices must be unique.', 'allowedAskAt');
    if (new Set(policy.allowedRequired).size !== policy.allowedRequired.length)
      issue('Requirement choices must be unique.', 'allowedRequired');
    if (
      policy.cardOnly &&
      (policy.channel !== 'staff_view' ||
        policy.assurance !== 'self' ||
        policy.history !== 'none' ||
        !policy.allowedRequired.some((value) => value) ||
        policy.outputs.some((value) => !['full_name', 'city', 'age_range'].includes(value)))
    )
      issue('Use only self-reported name, age band or city for a required card check.', 'cardOnly');
    if (policy.deskSkip?.allowed && !policy.allowedRequired.some((value) => value))
      issue('Only a required check can allow a desk skip.', 'deskSkip');
    if (policy.allowedRequired.some((value) => value) && !policy.alternative)
      issue('Required checks need an alternative.', 'alternative');
    if (
      policy.outputs.some((value) => value === 'age_threshold') !==
      (policy.ageThreshold !== undefined)
    )
      issue('A threshold output requires its fixed threshold.', 'ageThreshold');
    const ageDerived = policy.outputs.some((value) =>
      ['age_threshold', 'age_range', 'age'].includes(value),
    );
    if (ageDerived !== (policy.datePolicy !== undefined))
      issue('An age output requires its fixed civil-date policy.', 'datePolicy');
    if (
      policy.outputs.some((value) => value === 'birth_date') &&
      (policy.outputs.length !== 1 || !policy.necessity)
    )
      issue('Date of birth needs its own request and a documented necessity.', 'outputs');
    if ((policy.purpose === 'visit_receipt') !== (policy.channel === 'email_delivery'))
      issue('The channel must match the purpose.', 'channel');
    if (
      policy.purpose === 'day_pass_eligibility' &&
      policy.outputs.some((value) => value === 'email')
    )
      issue('Email requires a separate purpose.', 'outputs');
    if (
      policy.history !== 'none' &&
      (policy.use !== 'ongoing' || policy.updates !== 'follow_updates')
    )
      issue('History requires ongoing sharing with updates.', 'history');
    if (
      (policy.history === 'permitted_names' ||
        policy.history === 'permitted_names_and_portraits') &&
      !policy.outputs.some((value) => value === 'full_name')
    )
      issue('Name history requires full name output.', 'history');
    if (
      (policy.history === 'permitted_portraits' ||
        policy.history === 'permitted_names_and_portraits') &&
      !policy.outputs.some((value) => value === 'portrait')
    )
      issue('Portrait history requires portrait output.', 'history');
    if (
      policy.outputs.some((value) => value === 'city') &&
      policy.outputs.some((value) => value === 'address')
    )
      issue('Choose city or address.', 'outputs');
    if (
      policy.outputs.filter((v) => ['age_threshold', 'age_range', 'age', 'birth_date'].includes(v))
        .length > 1
    )
      issue('Choose one age output.', 'outputs');
  });

export type PassCheck = z.infer<typeof PassCheckSchema>;
export type PassQuestion = z.infer<typeof PassQuestionSchema>;
export type ProfileSharingPolicy = z.infer<typeof ProfileSharingPolicySchema>;

export function supportsProfileCheck(policy: ProfileSharingPolicy, required: boolean) {
  if (!policy.allowedRequired.some((v) => v === required)) return false;
  if (policy.purpose === 'visit_receipt')
    return (
      !required &&
      policy.assurance === 'endpoint' &&
      policy.use === 'once' &&
      policy.history === 'none'
    );
  return (
    policy.assurance === 'self' &&
    (['manager', 'staff', 'front-desk'].includes(policy.audienceId) ||
      (policy.audienceId.startsWith('session/') && policy.audienceId.length > 'session/'.length)) &&
    (required || (policy.history === 'none' && !policy.cardOnly && !policy.deskSkip?.allowed))
  );
}

export function policyAllowsCheck(policy: ProfileSharingPolicy, check: PassCheck): boolean {
  return (
    policy.policyId === check.policyId &&
    policy.version === check.policyVersion &&
    policy.allowedRequired.some((value) => value === check.required) &&
    policy.allowedAskAt.includes(check.askAt)
  );
}

// Compare parsed terms structurally; object key order is not part of a policy version.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function samePolicyVersion(
  existing: ProfileSharingPolicy,
  candidate: ProfileSharingPolicy,
): boolean {
  return (
    existing.policyId === candidate.policyId &&
    existing.version === candidate.version &&
    canonical(existing) === canonical(candidate)
  );
}

// Only issuer-authored conditions are disclosed before addition, never a beneficiary or a decision.
export const SharingConditionSchema = z.strictObject({
  recipient: PlainLineSchema(80),
  audience: PlainLineSchema(80),
  fields: z.array(PlainLineSchema(80)).min(1).max(10),
  askAt: z.enum(['when_added', 'first_scan']),
  alternative: PlainLineSchema(240),
});
export type SharingCondition = z.infer<typeof SharingConditionSchema>;
