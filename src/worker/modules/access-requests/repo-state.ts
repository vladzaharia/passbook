import type { SqlValue } from '../../platform/db.ts';
import { platformOpenSql } from '../idp/invitations/repo-platform.ts';

export type StoredStatus = 'open' | 'declined' | 'done';

export interface RequestRow {
  id: string;
  email: string;
  name: string;
  org_name: string;
  role: string | null;
  org_url: string | null;
  size: string;
  plan: string;
  purpose: string;
  message: string;
  time_zone: string;
  status: StoredStatus;
  submit_count: number;
  created_at: number;
  last_submitted_at: number;
  declined_at: number | null;
  decline_mail: 'none' | 'sent' | 'failed';
  done_at: number | null;
  state: 'pending' | 'invited' | 'done' | 'declined';
}

/** A linked invitation that was accepted. */
export const ACCEPTED_LINK = `EXISTS (SELECT 1 FROM platform_invitations a WHERE a.access_request_id = r.id AND a.accepted_at IS NOT NULL)`;

/** A linked invitation that can still be used. */
export function openLink(now: number) {
  const open = platformOpenSql('o', now);
  return {
    sql: `EXISTS (SELECT 1 FROM platform_invitations o WHERE o.access_request_id = r.id AND ${open.sql})`,
    params: open.params,
  };
}

/** The state an admin sees, from the stored status and the linked invitations. `r` is the request's alias. */
export function stateSql(now: number): { sql: string; params: SqlValue[] } {
  const open = openLink(now);
  return {
    sql: `CASE WHEN r.status = 'declined' THEN 'declined'
      WHEN r.status = 'done' OR ${ACCEPTED_LINK} THEN 'done'
      WHEN ${open.sql} THEN 'invited' ELSE 'pending' END`,
    params: open.params,
  };
}

/** The columns every read selects; `done_at` falls back to the first accepted link for a request not yet materialized. */
export function selectColumns(now: number): { sql: string; params: SqlValue[] } {
  const state = stateSql(now);
  return {
    sql: `r.id, r.email, r.name, r.org_name, r.role, r.org_url, r.size, r.plan, r.purpose, r.message, r.time_zone,
      r.status, r.submit_count, r.created_at, r.last_submitted_at, r.declined_at, r.decline_mail,
      COALESCE(r.done_at, (SELECT min(a.accepted_at) FROM platform_invitations a WHERE a.access_request_id = r.id AND a.accepted_at IS NOT NULL)) AS done_at,
      ${state.sql} AS state`,
    params: state.params,
  };
}
