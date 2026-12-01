import { IdSchema } from '../../../shared/contracts/common.ts';
import type { GuardReads } from './repo-guard.ts';
import {
  countOrgTemplates,
  type EventScope,
  eventScopeOf,
  readValidEventScope,
} from './repo-scope.ts';
import { readValidEventScopes } from './repo-scope-events.ts';

/** The reads `resolveSessionScope` makes: from D1, or from the guard's batch. */
export interface SessionScopeReads {
  countOrgTemplates: typeof countOrgTemplates;
  readValidEventScope: typeof readValidEventScope;
  readValidEventScopes: typeof readValidEventScopes;
}

export const dbScopeReads: SessionScopeReads = {
  countOrgTemplates,
  readValidEventScope,
  readValidEventScopes,
};

/**
 * The same answers from the guard's batch. Its admit ids are the session's own `accepts`, so every id
 * is covered; an event it did not find is read from D1 as before, so a miss never narrows to "unusable".
 */
export function guardScopeReads(reads: GuardReads): SessionScopeReads {
  const one = (mode: GuardReads['scanner']['mode'], id: string): EventScope | null =>
    eventScopeOf(mode, reads.events.get(id), reads.eventTemplates.get(id) ?? []);
  return {
    countOrgTemplates: async (_db, _orgId, _mode, ids) =>
      [...new Set(ids)].filter((id) => reads.usableTemplateIds.has(id)).length,
    readValidEventScope: async (db, orgId, mode, id) => {
      if (!IdSchema.safeParse(id).success) return null;
      return reads.events.has(id) ? one(mode, id) : readValidEventScope(db, orgId, mode, id);
    },
    readValidEventScopes: async (db, orgId, mode, ids) => {
      if (ids.some((id) => !reads.events.has(id)))
        return readValidEventScopes(db, orgId, mode, ids);
      if (ids.some((id) => !IdSchema.safeParse(id).success)) return null;
      const scopes: EventScope[] = [];
      for (const id of ids) {
        const scope = one(mode, id);
        if (!scope || scope.event.id !== id) return null;
        scopes.push(scope);
      }
      return scopes;
    },
  };
}
