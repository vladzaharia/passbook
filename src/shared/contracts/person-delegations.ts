import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';

export const DelegationActionSchema = z.enum([
  'list',
  'preview',
  'accept',
  'decline',
  'grant',
  'withdraw',
]);
const account = { expectedUserId: IdSchema };
const token = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);
const revision = z.number().int().positive();
export const DelegateRequestSchema = z.strictObject({
  ...account,
  requestId: IdSchema,
  action: DelegationActionSchema,
  expiresAt: TimestampSchema,
});
export const RedeemDelegationSchema = z.strictObject({ ...account, invitation: token });
export const RevokeDelegationSchema = z.strictObject({ ...account, revision });
export const DelegationSchema = z.strictObject({
  id: IdSchema,
  revision,
  action: DelegationActionSchema,
  requestId: IdSchema,
  expiresAt: TimestampSchema,
});
export const ActiveDelegationSchema = DelegationSchema.extend({ accepted: z.boolean() });
export type ActiveDelegation = z.infer<typeof ActiveDelegationSchema>;
export const DelegationInvitationSchema = DelegationSchema.extend({ invitation: token });
export type DelegateRequest = z.infer<typeof DelegateRequestSchema>;
export type DelegationAction = z.infer<typeof DelegationActionSchema>;
export type RedeemDelegation = z.infer<typeof RedeemDelegationSchema>;
export type RevokeDelegation = z.infer<typeof RevokeDelegationSchema>;
