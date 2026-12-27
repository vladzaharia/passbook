import type { SessionAuth } from '../../platform/auth.ts';
import { first, type SqlValue } from '../../platform/db.ts';
import { STEP_UP_SECONDS } from '../../platform/sign-in-guard.ts';
import { lifetimeFor } from '../auth/sessions.ts';
import { isPersonalSession } from './profile-session.ts';

export interface ProfileAccess {
  id: string;
  userId: string;
  revision: number;
  recoveryEpoch: number;
  accessRevision: number;
}

interface Predicate {
  sql: string;
  params: SqlValue[];
}

// Re-evaluate the browser credential in the statement that changes state.
// A new login, even a more recent login by another account, cannot authorize this edit.
export function personalSessionGuard(session: SessionAuth, now: number, write: boolean): Predicate {
  if (!isPersonalSession(session)) return { sql: '0', params: [] };
  const life = lifetimeFor(session.roles, 'oidc');
  return {
    sql: `EXISTS (
      SELECT 1 FROM sessions ps JOIN users pu ON pu.id = ps.user_id
      WHERE ps.id_hash = ? AND ps.user_id = ? AND pu.status = 'active'
        AND ps.revoked_at IS NULL AND ps.client = 'web' AND ps.amr = 'oidc'
        AND ps.scope_org_id IS NULL AND ps.expires_at > ? AND ps.idle_expires_at > ?
        AND ps.created_at > ? AND ps.last_seen_at > ?
        AND EXISTS(SELECT 1 FROM auth_identities pi WHERE pi.user_id=ps.user_id
          AND pi.provider='pocketid' AND pi.created_at<=ps.created_at)
        ${write ? 'AND ps.auth_time = ? AND ps.auth_time BETWEEN ? AND ?' : ''}
    )`,
    params: [
      session.sessionId,
      session.userId,
      now,
      now,
      now - life.absoluteMs,
      now - life.idleMs,
      ...(write ? [session.authTime, now - STEP_UP_SECONDS * 1000, now] : []),
    ],
  };
}

export async function findProfileAccess(
  db: D1Database,
  session: SessionAuth,
  now: number,
  write: boolean,
) {
  const auth = personalSessionGuard(session, now, write);
  return first<ProfileAccess>(
    db,
    `SELECT p.id, p.user_id AS userId, p.profile_revision AS revision,
       p.recovery_epoch AS recoveryEpoch, u.access_revision AS accessRevision
     FROM people p JOIN users u ON u.id = p.user_id
     WHERE p.user_id = ? AND p.status = 'active' AND ${auth.sql}`,
    [session.userId, ...auth.params],
  );
}

export function profileGuard(
  session: SessionAuth,
  profile: ProfileAccess,
  now: number,
  write: boolean,
): Predicate {
  const auth = personalSessionGuard(session, now, write);
  return {
    sql: `EXISTS (
      SELECT 1 FROM people pp JOIN users pa ON pa.id = pp.user_id
      WHERE pp.id = ? AND pp.user_id = ? AND pp.status = 'active'
        AND pp.profile_revision = ? AND pp.recovery_epoch = ? AND pa.access_revision = ?
    ) AND ${auth.sql}`,
    params: [
      profile.id,
      session.userId,
      profile.revision,
      profile.recoveryEpoch,
      profile.accessRevision,
      ...auth.params,
    ],
  };
}
