import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { RedeemResult } from './auto-redeem.ts';

/** What the requester's tray shows for one raised request (SDA §6). */
export type AskStage =
  | { s: 'idle' }
  | { s: 'waiting' }
  | { s: 'claimed' }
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
  if (!request) return responders === 0 ? { s: 'none' } : { s: 'idle' };
  if (redeem && 'lapsed' in redeem) return { s: 'expired' };
  switch (request.state) {
    case 'open':
      return { s: 'waiting' };
    case 'claimed':
      return { s: 'claimed' };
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
