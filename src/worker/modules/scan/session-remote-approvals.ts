import type { z } from 'zod';
import type { UpdateScanningSessionSchema } from '../../../shared/contracts/scanning-sessions-lifecycle.ts';
import type { Check } from '../../platform/authority-checks.ts';
import { entitled } from '../../platform/entitlements.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

type Input = z.infer<typeof UpdateScanningSessionSchema>;

/** Turning remote approval on needs `scanning.approvals` (waived in Test); turning it off, or leaving it, does not. */
export const remoteApprovalChecks = (row: ScanningSessionRow, input: Input): Check[] =>
  input.remoteApprovals === true && row.remote_approvals !== 1
    ? [entitled('scanning.approvals', undefined, { testWaived: true })]
    : [];

export const remoteApprovalPatch = (input: Input) =>
  input.remoteApprovals === undefined ? {} : { remote_approvals: input.remoteApprovals ? 1 : 0 };
