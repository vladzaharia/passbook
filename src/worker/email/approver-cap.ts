import { notice } from './org-closed.ts';

/** To every org admin when an approver reaches the hourly approval cap: someone may be approving in bulk. */
export const approverCapEmail = (base: string, org: string) =>
  notice(
    base,
    `Approval limit reached in ${org}`,
    `A staff member reached 60 approvals in an hour and was refused. Check Activity for who approved what, and sign out anyone who should not be approving.`,
    org,
    'Approval limit reached',
  );
