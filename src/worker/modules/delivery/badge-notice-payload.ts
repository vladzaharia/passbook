import { z } from 'zod';
import { BADGE_NOTICE_KINDS } from '../../email/staff-badge.ts';

/**
 * What a staff-badge notice queued for a Test pass carries in its outbox row: names and ids, never a
 * code, PIN or link. The message is rendered when it is captured, so the inbox shows the real mail.
 */
export const BadgeNoticePayloadSchema = z.object({
  kind: z.enum(BADGE_NOTICE_KINDS),
  audience: z.enum(['holder', 'admin']),
  staff: z.string(),
  staffId: z.string().optional(),
  badgeId: z.string().optional(),
  pass: z.string().optional(),
  /** One per send: a replayed job finds its row and files nothing more. */
  messageId: z.string().optional(),
});
export type BadgeNoticePayload = z.infer<typeof BadgeNoticePayloadSchema>;
