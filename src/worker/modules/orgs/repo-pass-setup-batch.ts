import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';
import {
  CAPABILITY_SELECT,
  type Capability,
  type CapabilitySelectRow,
  toCapability,
} from '../channels/repo.ts';
import { effectiveReleaseIdSql } from '../templates/repo-release-heads.ts';

/** The org's released Apple version per template, in one read (a template with none is absent). */
export async function releasedVersionsOf(
  db: D1Database,
  orgId: string,
  mode: Mode,
  templateIds: readonly string[],
): Promise<Map<string, string>> {
  if (!templateIds.length) return new Map();
  const select = effectiveReleaseIdSql({
    templateIdSql: 's.template_id',
    orgIdSql: 's.org_id',
    modeSql: 's.mode',
    providerSql: 's.provider',
  });
  const rows = await all<{ template_id: string; version: string }>(
    db,
    `SELECT s.template_id, r.version FROM
       (SELECT t.id AS template_id, ? AS org_id, ? AS mode, ? AS provider
        FROM templates t WHERE t.org_id = ? AND t.id IN (SELECT value FROM json_each(?))) s
     JOIN template_releases r ON r.id = (SELECT (${select}))`,
    [orgId, mode, 'apple', orgId, JSON.stringify(templateIds)],
  );
  return new Map(rows.map((r) => [r.template_id, r.version]));
}

/** What each `{ id, version }` of the org's templates can serve, in one read. */
export async function capabilitiesOf(
  db: D1Database,
  orgId: string,
  pairs: readonly { id: string; version: string | null }[],
): Promise<Map<string, Capability>> {
  const named = pairs.flatMap((p) => (p.version ? [{ t: p.id, v: p.version }] : []));
  const rows = named.length
    ? await all<CapabilitySelectRow & { template_id: string }>(
        db,
        `SELECT v.template_id, ${CAPABILITY_SELECT}
         FROM json_each(?) j
         JOIN templates t ON t.id = json_extract(j.value, '$.t') AND t.org_id = ?
         JOIN template_versions v ON v.template_id = t.id AND v.version = json_extract(j.value, '$.v')`,
        [JSON.stringify(named), orgId],
      )
    : [];
  const byId = new Map(rows.map((r) => [r.template_id, toCapability(r)]));
  return new Map(pairs.map((p) => [p.id, byId.get(p.id) ?? toCapability(null)]));
}

/** The stored asset lists of every version of the blueprint each template was made from. */
export async function sourceAssetsOf(
  db: D1Database,
  orgId: string,
  templateIds: readonly string[],
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!templateIds.length) return out;
  const rows = await all<{ template_id: string; assets: string }>(
    db,
    `SELECT t.id AS template_id, v.assets FROM templates t
     JOIN template_versions v ON v.template_id = t.source_blueprint
     WHERE t.org_id = ? AND t.id IN (SELECT value FROM json_each(?))`,
    [orgId, JSON.stringify(templateIds)],
  );
  for (const r of rows) out.set(r.template_id, [...(out.get(r.template_id) ?? []), r.assets]);
  return out;
}
