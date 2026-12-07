/** The Operator's Call manager for the gallery: a call already open (`case=call-waiting|call-claimed`). */
import type { ScanHelpRequest } from '../../shared/contracts/scan-help.ts';
import type { ScanApi } from './api/scan-api.ts';
import { GALLERY_NOW } from './visual-operator-record.ts';

export const CALL_CASES = ['call-waiting', 'call-claimed'] as const;

const ID = '01900000-0000-7000-8000-000000000001';

const call = (claimed: boolean): ScanHelpRequest => ({
  id: `${ID}-c`,
  sessionId: ID,
  zoneId: null,
  requesterScannerId: ID,
  requesterStaffId: null,
  requesterRole: null,
  requesterClass: 'scan',
  kind: 'help',
  topic: 'scanner_help',
  needs: 'manager',
  requestHash: null,
  passId: null,
  scanId: null,
  reasonCode: null,
  actionId: null,
  amount: null,
  max: null,
  state: claimed ? 'claimed' : 'open',
  level: 'normal',
  comingName: claimed ? 'Maya R.' : null,
  raisedAt: GALLERY_NOW - 42_000,
  expiresAt: GALLERY_NOW + 10 * 60_000,
  claimedByStaffId: null,
  claimedByScannerId: null,
  claimedAt: null,
  decidedByStaffId: null,
  decidedByScannerId: null,
  decidedAt: null,
  denyReason: null,
  resolvedBy: null,
  grantExpiresAt: null,
  usedScanId: null,
  version: 0,
  noteCount: 0,
});

/** The device's own open requests: none, or one Call manager request. */
export const callApi = (scenario: string): Partial<ScanApi> => {
  const open = scenario === 'call-waiting' || scenario === 'call-claimed';
  // The gallery has no hub socket, so nothing triggers the first read: the window's `online` event does.
  if (open)
    for (const ms of [200, 800]) setTimeout(() => window.dispatchEvent(new Event('online')), ms);
  return {
    listHelp: async () => ({
      items: open ? [call(scenario === 'call-claimed')] : [],
      nextCursor: null,
    }),
  };
};
