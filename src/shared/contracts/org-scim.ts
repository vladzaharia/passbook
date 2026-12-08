import { z } from 'zod';

/** Shown once, when the token is made. The org's directory sends it as `Authorization: Bearer`. */
export const OrgScimTokenSchema = z.object({
  token: z.string(),
  baseUrl: z.string(),
  createdAt: z.number().int(),
});

export const OrgScimRevokedSchema = z.object({ revoked: z.boolean() });

const SCHEMA_USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const SCHEMA_GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group';
export const SCIM_PATCH_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:PatchOp';
export const SCIM_USER_SCHEMA = SCHEMA_USER;
export const SCIM_GROUP_SCHEMA = SCHEMA_GROUP;

export const ScimIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

/** What the receiver reads of a pushed user; other keys are dropped. */
export const ScimUserBodySchema = z.object({
  userName: text(254),
  externalId: text(128).optional(),
  displayName: text(200).optional(),
  emails: z
    .array(z.object({ value: text(254), primary: z.boolean().optional() }))
    .max(10)
    .optional(),
  active: z.boolean().default(true),
});

export const MAX_SCIM_MEMBERS = 5000;
const MemberSchema = z.object({ value: ScimIdSchema });

export const ScimGroupBodySchema = z.object({
  displayName: text(200),
  externalId: text(128).optional(),
  members: z.array(MemberSchema).max(MAX_SCIM_MEMBERS).default([]),
});

/** Directories send `active` as a boolean or as "True"/"False". */
const flexibleBool = z.union([z.boolean(), z.enum(['True', 'False', 'true', 'false'])]);

export const ScimPatchSchema = z.object({
  schemas: z.array(z.string()).optional(),
  Operations: z
    .array(
      z.object({
        op: z.string().transform((v) => v.toLowerCase()),
        path: z.string().max(200).optional(),
        value: z.unknown().optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const parseFlexibleBool = (value: unknown): boolean | null => {
  const parsed = flexibleBool.safeParse(value);
  return parsed.success
    ? parsed.data === true || parsed.data === 'True' || parsed.data === 'true'
    : null;
};
