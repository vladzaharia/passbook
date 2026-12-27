import type { SessionAuth } from '../../platform/auth.ts';
import { all, first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ProfileAccess, profileGuard } from './repo-access.ts';

export async function createLease(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  expiresAt: number,
) {
  const now = ctx.clock.now();
  const guard = profileGuard(session, profile, now, true);
  const id = ctx.ids.id();
  const result = await first<{ id: string }>(
    ctx.env.DB,
    `INSERT INTO person_media(id,person_id,object_key,session_id_hash,recovery_epoch,profile_revision,created_at,expires_at,state)
      SELECT ?,?,?,?,?,?,?,?,'pending' WHERE ${guard.sql} RETURNING id`,
    [
      id,
      profile.id,
      `private/person-media/${ctx.ids.token()}`,
      session.sessionId,
      profile.recoveryEpoch,
      profile.revision,
      now,
      expiresAt,
      ...guard.params,
    ],
  );
  return result ? { id: result.id, expiresAt } : null;
}

export async function startUpload(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  id: string,
) {
  const now = ctx.clock.now();
  const guard = profileGuard(session, profile, now, true);
  return first<{ key: string }>(
    ctx.env.DB,
    `UPDATE person_media SET state='writing' WHERE id=? AND person_id=? AND session_id_hash=?
      AND state='pending' AND expires_at>? AND profile_revision=? AND recovery_epoch=? AND ${guard.sql}
      RETURNING object_key AS key`,
    [
      id,
      profile.id,
      session.sessionId,
      now,
      profile.revision,
      profile.recoveryEpoch,
      ...guard.params,
    ],
  );
}

export async function stageUpload(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  id: string,
  bytes: number,
) {
  const now = ctx.clock.now();
  const guard = profileGuard(session, profile, now, true);
  const result = await run(
    ctx.env.DB,
    `UPDATE person_media SET state='staged',byte_length=? WHERE id=? AND person_id=? AND session_id_hash=?
      AND state='writing' AND expires_at>? AND profile_revision=? AND recovery_epoch=? AND ${guard.sql}`,
    [
      bytes,
      id,
      profile.id,
      session.sessionId,
      now,
      profile.revision,
      profile.recoveryEpoch,
      ...guard.params,
    ],
  );
  return result.changes === 1;
}

export function abandonUpload(db: D1Database, personId: string, id: string) {
  return run(
    db,
    `UPDATE person_media SET state='superseded' WHERE person_id=? AND id=? AND state IN ('writing','staged')`,
    [personId, id],
  );
}

export function visibleObject(
  ctx: ServiceContext,
  session: SessionAuth,
  profile: ProfileAccess,
  id: string,
) {
  const guard = profileGuard(session, profile, ctx.clock.now(), true);
  return first<{ key: string; length: number }>(
    ctx.env.DB,
    `SELECT object_key AS key, byte_length AS length FROM person_media
     WHERE person_id=? AND id=? AND state IN ('current','history') AND ${guard.sql}`,
    [profile.id, id, ...guard.params],
  );
}

export async function expiredPortraits(db: D1Database, now: number) {
  await run(
    db,
    `DELETE FROM person_media WHERE id IN (
       SELECT id FROM person_media WHERE state IN ('pending','writing','staged','superseded')
       AND expires_at<=? ORDER BY expires_at LIMIT 64)`,
    [now],
  );
  return all<{ key: string }>(
    db,
    'SELECT object_key AS key FROM person_media_gc WHERE remove_after<=? ORDER BY remove_after LIMIT 64',
    [now],
  );
}

export function confirmCleanup(db: D1Database, keys: string[]) {
  return run(
    db,
    'DELETE FROM person_media_gc WHERE object_key IN (SELECT value FROM json_each(?))',
    [JSON.stringify(keys)],
  );
}
