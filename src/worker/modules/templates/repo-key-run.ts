import type { SqlValue } from '../../platform/db.ts';
import { keyHoldsScope, keyLive } from '../../platform/repo-api-key-sql.ts';
import { orgEpochMatchSql, orgEpochParams } from '../passes/repo-authority.ts';
import { creatorGrantsParams, creatorGrantsSql } from './repo-key-creator.ts';

/** The scopes a key holds to run the pass assistant: the run, and authoring the template it makes. */
export const KEY_RUN_SCOPES = ['assistant:run', 'templates:write'] as const;

/** The key a deferred run acts through: its immutable id (its org is the run's; the creator is the authority's member). */
export interface DeferredKeyRef {
  keyId: string;
}

/**
 * The key-only part of a run's grant: the actor row `a` is a Test key (`a.mode`), not limited to
 * templates or styles, and holds `assistant:run`. The grant's own principal proves it is live, in the
 * org at its captured revision and holds `templates:write`.
 */
export function keyRunGrantSql(keyId: string): { sql: string; params: SqlValue[] } {
  const held = keyHoldsScope('k', 'assistant:run');
  return {
    sql: `a.mode = 'test' AND EXISTS (SELECT 1 FROM api_keys k WHERE k.id = ? AND k.restricted = 0 AND ${held.sql})`,
    params: [keyId, ...held.params],
  };
}

/**
 * The whole proof as a bare condition, for a step or a statement outside a grant: the key is live and
 * unlimited, a Test key of this org at its captured revision, holds both scopes, and its creator is still
 * a member whose roles grant `templates:author` (the creator rule for keys).
 */
export function keyRunSql(
  orgId: string,
  orgAccessRevision: number,
  key: DeferredKeyRef,
  creator: { membershipId: string; userId: string },
  now: number,
): { sql: string; params: SqlValue[] } {
  const live = keyLive('k', now);
  const run = keyHoldsScope('k', KEY_RUN_SCOPES[0]);
  const author = keyHoldsScope('k', KEY_RUN_SCOPES[1]);
  return {
    sql: `EXISTS (SELECT 1 FROM api_keys k JOIN orgs o ON o.id = ? AND ${orgEpochMatchSql('o')}
      WHERE k.id = ? AND k.org_id = o.id AND k.mode = 'test'
        AND ${live.sql} AND ${run.sql} AND ${author.sql} AND ${creatorGrantsSql})`,
    params: [
      orgId,
      ...orgEpochParams(orgAccessRevision),
      key.keyId,
      ...live.params,
      ...run.params,
      ...author.params,
      ...creatorGrantsParams(creator.membershipId, creator.userId, 'templates:author'),
    ],
  };
}
