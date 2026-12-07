import type { z } from 'zod';
import type { AccessPlan, AccessSize } from '../../../shared/contracts/access-request.ts';
import type {
  AccessRequestDetail,
  AccessRequestSummarySchema,
} from '../../../shared/contracts/access-requests.ts';
import type { InvitationRow, RequestRow } from './repo.ts';

type Summary = z.infer<typeof AccessRequestSummarySchema>;

export const toSummary = (r: RequestRow): Summary => ({
  id: r.id,
  state: r.state,
  name: r.name,
  email: r.email,
  orgName: r.org_name,
  plan: r.plan as AccessPlan,
  size: r.size as AccessSize,
  submitCount: r.submit_count,
  createdAt: r.created_at,
  lastSubmittedAt: r.last_submitted_at,
});

export const toDetail = (
  r: RequestRow,
  invitations: InvitationRow[],
  flags: AccessRequestDetail['flags'],
): AccessRequestDetail => ({
  ...toSummary(r),
  role: r.role,
  orgUrl: r.org_url,
  purpose: r.purpose,
  message: r.message,
  timeZone: r.time_zone,
  declinedAt: r.declined_at,
  declineMail: r.decline_mail,
  doneAt: r.done_at,
  invitations: invitations.map((i) => ({ id: i.id, state: i.state, createdAt: i.created_at })),
  flags,
});

export const encodeCursor = (r: Pick<RequestRow, 'last_submitted_at' | 'id'>) =>
  btoa(`${r.last_submitted_at}:${r.id}`).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function decodeCursor(cursor: string): { lastSubmittedAt: number; id: string } | null {
  try {
    const raw = atob(cursor.replace(/-/g, '+').replace(/_/g, '/'));
    const at = raw.indexOf(':');
    const lastSubmittedAt = Number(raw.slice(0, at));
    const id = raw.slice(at + 1);
    return at > 0 && Number.isFinite(lastSubmittedAt) && id ? { lastSubmittedAt, id } : null;
  } catch {
    return null;
  }
}
