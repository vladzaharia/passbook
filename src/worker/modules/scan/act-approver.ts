import type { OverrideSpend } from './repo-override-grant.ts';
import type { ScanRedeem } from './repo-redeem-grant.ts';
import type { ApprovalDecision, ScanApprover } from './scan-write-grant.ts';

/** Who approved a scan, as the commit sees it. `approvedBy` is the tapper under Approve as. */
export interface ApprovedInput {
  approvedBy: string | null;
  approvedRole?: 'door' | 'desk' | 'manager' | null;
  approvedAuthEpoch: number | null;
  approvedSole?: boolean;
  approvedRedeem?: Omit<ScanRedeem, 'scanId'>;
  approvedOverride?: Omit<OverrideSpend, 'scanId'>;
  /** Approve as: the named person the grant fences, whose name the scan records as `approved_for`. */
  approvedAs?: { staffId: string; role: 'desk' | 'manager'; authEpoch: number };
  decided?: ApprovalDecision;
}

/** The approver the scan's grant pins, or null when nobody approved. */
export function approverOf(i: ApprovedInput, scanId: string): ScanApprover | null {
  if (i.approvedAs)
    return {
      id: i.approvedAs.staffId,
      authEpoch: i.approvedAs.authEpoch,
      deskOk: i.approvedAs.role === 'desk',
      approvedFor: i.approvedAs.staffId,
      ...(i.decided ? { decided: { scanId, detail: i.decided } } : {}),
    };
  if (!i.approvedBy || i.approvedAuthEpoch === null) return null;
  return {
    id: i.approvedBy,
    authEpoch: i.approvedAuthEpoch,
    deskOk: i.approvedRole === 'desk',
    ...(i.approvedSole ? { sole: { scanId } } : {}),
    ...(i.approvedRedeem ? { redeem: { ...i.approvedRedeem, scanId } } : {}),
    ...(i.approvedOverride ? { override: { ...i.approvedOverride, scanId } } : {}),
    ...(i.decided ? { decided: { scanId, detail: i.decided } } : {}),
  };
}
