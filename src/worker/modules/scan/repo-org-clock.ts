import { TimeZoneSchema } from '../../../shared/contracts/scan-base.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import { first, stmt } from '../../platform/db.ts';

const SQL = "SELECT value FROM settings WHERE scope = ? AND key = 'org.timeZone'";

/** The org's `org.timeZone` (unset: the default zone), to batch with other reads. */
export const orgTimeZoneStmt = (db: D1Database, orgId: string): D1PreparedStatement =>
  stmt(db, SQL, [`org:${orgId}`]);

/** The zone a stored `org.timeZone` setting value holds; the default when unset or no longer valid. */
export function parseOrgTimeZone(value: string | null | undefined): string {
  if (value == null) return resolveOrgTimeZone(null);
  try {
    const zone = TimeZoneSchema.safeParse(JSON.parse(value));
    return resolveOrgTimeZone(zone.success ? zone.data : null);
  } catch {
    return resolveOrgTimeZone(null);
  }
}

/** The zone a `orgTimeZoneStmt` result holds; the default when unset or no longer valid. */
export function orgTimeZoneOf(result: D1Result | undefined): string {
  return parseOrgTimeZone((result?.results?.[0] as { value: string } | undefined)?.value);
}

export async function readOrgTimeZone(db: D1Database, orgId: string): Promise<string> {
  const row = await first<{ value: string }>(db, SQL, [`org:${orgId}`]);
  return parseOrgTimeZone(row?.value);
}
