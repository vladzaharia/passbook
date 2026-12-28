import type { z } from 'zod';
import type { ScanHelpDetailSchema, ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { RedeemResult } from './auto-redeem.ts';
import type { StepUpAsk, StepUpBody } from './help-api.ts';
import type { ApprovalReceipt } from './help-receipts.ts';
import type { ScannerHelpState } from './requester.ts';

type HelpApi = Pick<
  ScanApi,
  | 'act'
  | 'undo'
  | 'raiseHelp'
  | 'exchangeProfileReferral'
  | 'cancelProfileReferral'
  | 'listHelp'
  | 'helpDetail'
  | 'claimHelp'
  | 'releaseHelp'
  | 'resolveHelp'
  | 'cancelHelp'
  | 'addHelpNote'
  | 'approvalReceipts'
>;

export type HelpDetail = z.infer<typeof ScanHelpDetailSchema>;

export interface HelpSnapshot {
  /** Requests a responder can answer: open or claimed, not lapsed by the clock. */
  open: readonly ScanHelpRequest[];
  /** Requests this device raised, newest first. */
  mine: readonly ScanHelpRequest[];
  /** Responders the last raise rang. 0 hides Ask a manager (SDA §8). */
  lastResponders: number | null;
  /** From the last raise: whether an online responder can reach the level (null from an older server), and the level. */
  lastReachable: boolean | null;
  lastNeedsLevel: ScanHelpRequest['needsLevel'];
  /** The responder's read of each request they hold: the card, names, level and summary. */
  details: Readonly<Record<string, HelpDetail>>;
  /** What this person's badge approved elsewhere in the last 24 h. */
  receipts: readonly ApprovalReceipt[];
  /** Call manager, from this device's point of view. */
  scannerHelp: ScannerHelpState;
}

export interface HelpRing {
  id: string;
  level: 'normal' | 'escalated';
  /** `hub` is a doorbell, `poll` a request first seen while the hub was away. */
  source: 'hub' | 'poll';
}

export interface HelpDeps {
  api: HelpApi;
  now(): number;
  newKey(): string;
  onRing(ring: HelpRing): void;
  onRedeemed(id: string, result: RedeemResult): void;
  /** Opens the PIN tray for a step-up; null when the person dismisses it. Without it a below-level approve stays refused. */
  stepUp?(need: StepUpAsk): Promise<StepUpBody | null>;
}
