import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { HelpDetail, HelpSnapshot } from './help-types.ts';
import type { ApprovalReceipt } from './help-receipts.ts';
import { scannerHelpOf } from './requester.ts';

/** What the store holds, read once to build the snapshot the screens see. */
export interface HelpState {
  byId: ReadonlyMap<string, ScanHelpRequest>;
  mine: ReadonlySet<string>;
  details: ReadonlyMap<string, HelpDetail>;
  reach: ReadonlyMap<string, { responders: number; reachable: boolean | null }>;
  receipts: readonly ApprovalReceipt[];
  callId: string | null;
  lapsed: boolean;
  lastResponders: number | null;
  lastReachable: boolean | null;
  lastNeedsLevel: ScanHelpRequest['needsLevel'];
  now: number;
  live(r: ScanHelpRequest): boolean;
}

export function buildSnapshot(s: HelpState): HelpSnapshot {
  const call = s.callId ? s.reach.get(s.callId) : undefined;
  return {
    open: [...s.byId.values()]
      .filter((r) => s.live(r) && !s.mine.has(r.id))
      .sort((a, b) => a.raisedAt - b.raisedAt),
    mine: [...s.mine]
      .map((id) => s.byId.get(id))
      .filter((r): r is ScanHelpRequest => r !== undefined)
      .sort((a, b) => b.raisedAt - a.raisedAt),
    lastResponders: s.lastResponders,
    lastReachable: s.lastReachable,
    lastNeedsLevel: s.lastNeedsLevel,
    details: Object.fromEntries(s.details),
    receipts: s.receipts,
    scannerHelp: s.callId
      ? scannerHelpOf(
          s.byId.get(s.callId) ?? null,
          call?.reachable ?? null,
          call?.responders ?? null,
          s.now,
        )
      : s.lapsed
        ? { s: 'expired' }
        : { s: 'idle' },
  };
}
