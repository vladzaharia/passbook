import type { z } from 'zod';
import {
  ScreenActDoneSchema,
  ScreenActGrantSchema,
  type ScreenActPinSchema,
  type ScreenActReadSchema,
  type ScreenActRedeemSchema,
} from '../../../shared/contracts/scan-screen-act.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { badgeSend } from '../api/scan-api-badge.ts';
import type { Call } from '../api/scan-api-support.ts';

/**
 * The three steps of one staff act on a customer screen. Each body carries a badge read, a PIN or a
 * grant, so each is sent once, never replayed, and never named in an error.
 */
export function createScreenActApi(api: Pick<ScanApi, 'request'>) {
  const send = badgeSend(api.request);
  const once = (call?: Call): Call => ({ ...call, retry: false });
  return {
    read: (body: z.input<typeof ScreenActReadSchema>, call?: Call) =>
      send('/screen/act/read', ScreenActGrantSchema, body, once(call)),
    pin: (body: z.input<typeof ScreenActPinSchema> & { act: string }, call?: Call) =>
      send('/screen/act/pin', ScreenActGrantSchema, body, once(call)),
    redeem: (body: z.input<typeof ScreenActRedeemSchema>, call?: Call) =>
      send('/screen/act', ScreenActDoneSchema, body, once(call)),
  };
}

export type ScreenActApi = ReturnType<typeof createScreenActApi>;
