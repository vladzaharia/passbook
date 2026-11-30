import { first } from '../../platform/db.ts';
import { keyRunSql } from '../templates/repo-key-run.ts';
import type { KeyCreator } from './tools/authority.ts';

/** The key is live, Test, unrestricted, holds both run scopes and its creator still authors templates. */
export async function keyRunHolds(
  db: D1Database,
  orgId: string,
  orgAccessRevision: number,
  keyId: string,
  creator: KeyCreator,
  now: number,
): Promise<boolean> {
  const proof = keyRunSql(orgId, orgAccessRevision, { keyId }, creator, now);
  return (
    (await first(
      db,
      `SELECT 1 AS ok WHERE ${proof.sql} AND EXISTS (SELECT 1 FROM api_keys WHERE id = ? AND restricted = 0)`,
      [...proof.params, keyId],
    )) !== null
  );
}
