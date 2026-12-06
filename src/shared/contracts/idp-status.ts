import { z } from 'zod';
import { TimestampSchema } from './common.ts';

/** Why the page can show a state even when the binding says nothing. */
export const IDP_STATES = ['absent', 'unreachable', 'auth', 'ok'] as const;
export const IdpStateSchema = z.enum(IDP_STATES);

/** `fix`: Set up repairs it (`setup`), the owner changes Polaris ID (`owner`) or the connector config needs a deploy (`deploy`). */
export const IdpIssueSchema = z.object({
  /** The stable word before any `:`, such as `role_unplaced`. */
  code: z.string(),
  /** The part after the `:`, a role key, or null. */
  role: z.string().nullable(),
  severity: z.enum(['blocks_setup', 'warning']),
  fix: z.enum(['setup', 'owner', 'deploy']),
});
export type IdpIssue = z.infer<typeof IdpIssueSchema>;

export const IdpSignupSchema = z.object({
  allowUserSignups: z.enum(['disabled', 'withToken', 'open']),
  emailVerification: z.enum(['disabled', 'optional', 'required']),
  requireUserEmail: z.boolean(),
  emailsVerified: z.boolean(),
  defaultGroups: z.number().int(),
  mail: z.boolean(),
});

export const IdpClientSchema = z.object({
  name: z.string(),
  id: z.string(),
  restricted: z.boolean(),
  allowedRoles: z.array(z.string()),
  logo: z.boolean(),
  callbacks: z.number().int(),
});

export const IdpStatusSchema = z.object({
  connected: z.boolean(),
  state: IdpStateSchema,
  transport: z.literal('service_binding'),
  /** `v2` or `admin`; null when the binding did not answer. */
  layout: z.string().nullable(),
  /** Polaris ID's public address; null when the connector is absent. */
  origin: z.string().nullable(),
  mode: z.enum(['dry_run', 'live']).nullable(),
  frozen: z.boolean().nullable(),
  keyExpiresAt: TimestampSchema.nullable(),
  /** @deprecated Use `issues`. Warnings and unsafe settings the binding found, by code. */
  problems: z.array(z.string()),
  /** What stops a setup run as a whole, by code. */
  setupBlock: z.array(z.string()),
  issues: z.array(IdpIssueSchema),
  signup: IdpSignupSchema.nullable(),
  client: IdpClientSchema.nullable(),
  budget: z.record(z.string(), z.object({ day: z.number(), limit: z.number() })),
  lastScimAt: TimestampSchema.nullable(),
  drift: z.record(z.string(), z.number().int()),
  breakerOpen: z.boolean(),
  /** The binding can add and remove protected members (platform admins); null when it did not answer. */
  protectedMembers: z.boolean().nullable(),
});
