import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { BadgeReadSchema } from './scan-badge-step-up.ts';
import { ScanPinSchema } from './scan-base.ts';

/** What a customer screen lets staff do on the spot. Each is one grant for one act, redeemed once. */
export const SCREEN_ACTS = ['pause', 'sound', 'reload'] as const;
export const ScreenActSchema = z.enum(SCREEN_ACTS);
export type ScreenAct = z.infer<typeof ScreenActSchema>;

/** A grant lives for the sheet's own idle limit and no longer. */
export const SCREEN_ACT_TTL_MS = 20_000;

/** `POST /scan/screen/act/read`: a badge read for one act. */
export const ScreenActReadSchema = z.strictObject({ act: ScreenActSchema, read: BadgeReadSchema });
/** `POST /scan/screen/act/pin`: the personal PIN of a read that asked for it. */
export const ScreenActPinSchema = z.strictObject({ grant: IdSchema, pin: ScanPinSchema });
/** `POST /scan/screen/act`: redeem the grant for the act it was made for. */
export const ScreenActRedeemSchema = z.strictObject({ grant: IdSchema, act: ScreenActSchema });

/** The grant, or the ask for the personal PIN. No name, level or factor. */
export const ScreenActGrantSchema = z.strictObject({
  grant: IdSchema,
  expiresAt: TimestampSchema,
  needsPin: z.literal(true).optional(),
});
/** The act is done on the screen itself; the server keeps nothing of it. */
export const ScreenActDoneSchema = z.strictObject({ ok: z.literal(true), act: ScreenActSchema });

export const SCREEN_ACT_AUDIT_ACTIONS = ['scan.screen.act', 'scan.screen.act_refused'] as const;
