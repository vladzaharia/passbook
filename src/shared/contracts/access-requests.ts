import { z } from 'zod';
import { ACCESS_PLANS, ACCESS_SIZES } from './access-request.ts';

/** The Console's access-request inbox (platform admins). The site form is `access-request.ts`. */

export const ACCESS_REQUEST_STATES = ['pending', 'invited', 'done', 'declined'] as const;
export const AccessRequestStateSchema = z.enum(ACCESS_REQUEST_STATES);
export type AccessRequestState = z.infer<typeof AccessRequestStateSchema>;

export const ListAccessRequestsQuerySchema = z.strictObject({
  state: z.enum([...ACCESS_REQUEST_STATES, 'all']).default('pending'),
  q: z.string().trim().min(2).max(120).optional(),
  /** base64url of `${lastSubmittedAt}:${id}`. */
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const AccessRequestSummarySchema = z.object({
  id: z.string(),
  state: AccessRequestStateSchema,
  name: z.string(),
  email: z.string(),
  orgName: z.string(),
  plan: z.enum(ACCESS_PLANS),
  size: z.enum(ACCESS_SIZES),
  submitCount: z.number().int(),
  createdAt: z.number().int(),
  lastSubmittedAt: z.number().int(),
});

export const AccessRequestListSchema = z.object({
  items: z.array(AccessRequestSummarySchema),
  nextCursor: z.string().nullable(),
  /** Pending requests overall, whatever the filter: the nav badge reads it with limit=1. */
  pending: z.number().int(),
});

export const AccessRequestInvitationSchema = z.object({
  id: z.string(),
  /** `ended`: no longer standing for another reason (replaced by a resend, or its sender lost the right to invite). */
  state: z.enum(['pending', 'accepted', 'expired', 'revoked', 'ended']),
  createdAt: z.number().int(),
});

export const AccessRequestFlagsSchema = z.object({
  /** The address belongs to a PassBook user. */
  userId: z.string().nullable(),
  /** Orgs whose admin members' email domain or website host matches; free-mail domains never match. At most 5. */
  orgs: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      slug: z.string(),
      via: z.enum(['members', 'website']),
    }),
  ),
});

export const AccessRequestDetailSchema = AccessRequestSummarySchema.extend({
  role: z.string().nullable(),
  orgUrl: z.string().nullable(),
  purpose: z.string(),
  message: z.string(),
  timeZone: z.string(),
  declinedAt: z.number().int().nullable(),
  declineMail: z.enum(['none', 'sent', 'failed']),
  doneAt: z.number().int().nullable(),
  invitations: z.array(AccessRequestInvitationSchema),
  flags: AccessRequestFlagsSchema,
});
export type AccessRequestDetail = z.infer<typeof AccessRequestDetailSchema>;

export const DeclineAccessRequestSchema = z.strictObject({ email: z.boolean().default(false) });

/** Delete takes no body and answers 204. */
