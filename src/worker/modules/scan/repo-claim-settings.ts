import { stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import {
  orgSettingsStmtIfCold,
  platformSettingsStmt,
  primeOrgSettings,
} from '../settings/service.ts';

interface ScopedRow {
  scope: string;
  key: string;
  value: string;
}

/**
 * The claim's platform settings read. While the org's settings are not cached it also reads the org's rows in
 * the same statement (the accepted-code layers need the org default), so the check-in adds no trip or statement.
 */
export function planClaimSettings(ctx: ServiceContext, orgId: string) {
  const cold = orgSettingsStmtIfCold(ctx, orgId) !== null;
  const db = ctx.env.DB;
  return {
    stmt: cold
      ? stmt(db, 'SELECT scope, key, value FROM settings WHERE scope IN (?, ?)', [
          'platform',
          `org:${orgId}`,
        ])
      : platformSettingsStmt(db),
    /** The platform rows as a plain result; the org rows prime the cache. */
    take(result: D1Result): D1Result {
      if (!cold) return result;
      const rows = (result.results ?? []) as ScopedRow[];
      const pick = (scope: string) => ({
        ...result,
        results: rows.filter((r) => r.scope === scope),
      });
      primeOrgSettings(ctx, orgId, pick(`org:${orgId}`));
      return pick('platform');
    },
  };
}
