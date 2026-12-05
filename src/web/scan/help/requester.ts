import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { RedeemResult } from './auto-redeem.ts';

/** What the requester's tray shows for one raised request (SDA §6). */
export type AskStage =
  | { s: 'idle' }
  | { s: 'waiting' }
  /** `coming`: the responder chose Go to device; the ring counts to the request's expiry. */
  | { s: 'claimed'; coming?: { name: string; until: number } }
  | { s: 'redeeming' }
  | { s: 'approved' }
  | { s: 'denied'; reason: ScanHelpRequest['denyReason'] }
  | { s: 'expired' }
  | { s: 'cancelled' }
  | { s: 'none' };

/** The tray state of a request, the redeem of its grant, and how many devices the raise rang. */
export function stageOf(
  request: ScanHelpRequest | null,
  redeem: RedeemResult | null,
  responders: number | null,
): AskStage {
  if (!request) return { s: 'idle' };
  // Nobody was rung: the request waits on the server, and the tray offers the PIN (SDA §8).
  if (request.state === 'open' && responders === 0) return { s: 'none' };
  if (redeem && 'lapsed' in redeem) return { s: 'expired' };
  switch (request.state) {
    case 'open':
      return { s: 'waiting' };
    case 'claimed':
      return request.comingName
        ? { s: 'claimed', coming: { name: request.comingName, until: request.expiresAt } }
        : { s: 'claimed' };
    case 'approved':
      return { s: 'redeeming' };
    case 'used':
      return { s: 'approved' };
    case 'denied':
      return { s: 'denied', reason: request.denyReason };
    case 'cancelled':
      return { s: 'cancelled' };
    default:
      return { s: 'expired' };
  }
}

export type BuddyFeel = 'curious' | 'happy' | 'sad' | null;

export const feelOf = (stage: AskStage): BuddyFeel =>
  stage.s === 'waiting' || stage.s === 'claimed' || stage.s === 'redeeming'
    ? 'curious'
    : stage.s === 'approved'
      ? 'happy'
      : stage.s === 'denied' || stage.s === 'expired'
        ? 'sad'
        : null;

/** The requester's handle on one hold: the stage, and ask and cancel. */
export interface RequesterHelp {
  stage: AskStage;
  busy: boolean;
  ask(): void;
  cancel(): void;
}
