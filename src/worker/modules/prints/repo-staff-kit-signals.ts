import type { Mode } from '../../../shared/contracts/common.ts';
import type { SetupSignal } from '../../../shared/staff-training/module-types.ts';
import { all, first, placeholders } from '../../platform/db.ts';

/** The §7.2 signals read from the org's data rather than the session's settings. */
export type DataSignal = Extract<
  SetupSignal,
  | 'several_doors'
  | 'counted_place'
  | 'bundle_template'
  | 'guest_template'
  | 'badge_signin'
  | 'badge_template'
  | 'stamp_store_coupon_template'
  | 'livecode_in_use'
  | 'marquee_paired'
  | 'lobby_paired'
  | 'operator_paired'
  | 'managers_set'
  | 'tags_linked'
  | 'guest_codes'
  | 'prints_issued'
>;

/** The signals that carry a count, capped so a big org reads a bounded number of rows. */
type CountSignal = 'managers_set' | 'tags_linked' | 'guest_codes' | 'prints_issued';
const COUNT_CAP = 100;

type Row = Record<DataSignal, 0 | 1> & Record<`n_${CountSignal}`, number>;

export interface DataFacts {
  signals: Set<DataSignal>;
  counts: Partial<Record<CountSignal, number>>;
}

/** The session's paired devices of one role: `d.session_id` ties them to the session, `s` is the scanner. */
const PAIRED = `FROM scanning_devices d JOIN scanners s ON s.id = d.scanner_id AND s.org_id = d.org_id AND s.mode = d.mode
       WHERE d.session_id = ? AND d.org_id = ? AND d.mode = ? AND s.revoked_at IS NULL AND s.token_hash IS NOT NULL`;

/** Live guest codes (not expired) and active hosts: one source for the signal and its count. */
const GUEST_ROWS = `SELECT 1 FROM pass_quad_codes WHERE org_id = ? AND mode = ? AND source = 'guest' AND retired_at IS NULL AND (expires_at IS NULL OR expires_at > ?)
       UNION ALL SELECT 1 FROM scan_hosts WHERE org_id = ? AND mode = ? AND active = 1`;

/** Printed passes still in play, on the templates the session accepts. */
const PRINT_ROWS = `SELECT 1 FROM pass_prints pp JOIN passes p ON p.id = pp.pass_id
       WHERE pp.org_id = ? AND pp.mode = ? AND pp.status <> 'voided' AND p.template_id IN (SELECT id FROM tpl)`;

/** The accepted templates: `null` is every active non-blueprint template of the org. */
function acceptedWhere(orgId: string, ids: readonly string[] | null): [string, string[]] {
  if (ids === null) return ['t.org_id = ? AND t.blueprint = 0', [orgId]];
  if (ids.length === 0) return ['0', []];
  return [
    `(t.org_id = ? OR t.org_id IS NULL) AND t.id IN (${placeholders(ids.length)})`,
    [orgId, ...ids],
  ];
}

export interface FormTemplateRow {
  id: string;
  active_version: string | null;
  has_paper: 0 | 1;
  paper_size: string | null;
  paper_kind: string | null;
}

/** The accepted templates with their print design's size and kind (null without a design). */
export function formTemplates(
  db: D1Database,
  orgId: string,
  templateIds: readonly string[] | null,
): Promise<FormTemplateRow[]> {
  const [where, args] = acceptedWhere(orgId, templateIds);
  return all<FormTemplateRow>(
    db,
    `SELECT t.id, t.active_version, json_type(v.manifest, '$.paper') IS NOT NULL AS has_paper,
            json_extract(v.manifest, '$.paper.size') AS paper_size,
            json_extract(v.manifest, '$.paper.kind') AS paper_kind
       FROM templates t
       JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
      WHERE t.status = 'active' AND ${where}`,
    args,
  );
}

/**
 * Template signals look at the templates the session accepts (`null`: every active template of the org).
 * Zones count the session's linked zones, or every open zone of the org when it links none.
 */
export async function dataSignals(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
  templateIds: readonly string[] | null,
  now: number,
): Promise<Set<DataSignal>> {
  return (await dataFacts(db, orgId, mode, sessionId, templateIds, now)).signals;
}

/** `dataSignals` with the counts the Console shows beside a reason. */
export async function dataFacts(
  db: D1Database,
  orgId: string,
  mode: Mode,
  sessionId: string,
  templateIds: readonly string[] | null,
  now: number,
): Promise<DataFacts> {
  const [tplWhere, tplArgs] = acceptedWhere(orgId, templateIds);
  const row = await first<Row>(
    db,
    `WITH tpl AS (
       SELECT t.id, v.manifest AS m, v.pass_json AS p FROM templates t
         JOIN template_versions v ON v.template_id = t.id AND v.version = t.active_version
        WHERE t.status = 'active' AND ${tplWhere}
     ),
     linked AS (
       SELECT z.occupancy FROM scanning_session_zones l
         JOIN scan_zones z ON z.id = l.zone_id AND z.org_id = ? AND z.archived_at IS NULL
        WHERE l.session_id = ?
     ),
     zones AS (
       SELECT occupancy FROM linked
       UNION ALL
       SELECT occupancy FROM scan_zones
        WHERE org_id = ? AND archived_at IS NULL AND NOT EXISTS (SELECT 1 FROM linked)
     )
     SELECT
       (SELECT count(*) FROM zones) > 1 AS several_doors,
       EXISTS (SELECT 1 FROM zones WHERE occupancy <> 'off') AS counted_place,
       EXISTS (SELECT 1 FROM tpl WHERE json_type(m, '$.stamps') IS NOT NULL
               OR json_type(p, '$.storeCard') IS NOT NULL OR json_type(p, '$.coupon') IS NOT NULL)
         AS stamp_store_coupon_template,
       EXISTS (SELECT 1 FROM tpl, json_each(tpl.m, '$.scan.access.plans') j
                WHERE json_extract(j.value, '$.kind') = 'guest') AS guest_template,
       EXISTS (SELECT 1 FROM tpl JOIN passes p ON p.template_id = tpl.id AND p.org_id = ? AND p.mode = ?
                 JOIN bundle_passes bp ON bp.pass_id = p.id
                 JOIN bundles b ON b.id = bp.bundle_id AND b.org_id = p.org_id AND b.mode = p.mode)
         AS bundle_template,
       EXISTS (SELECT 1 FROM scan_staff_badges WHERE org_id = ? AND mode = ? AND ended_at IS NULL)
         AS badge_signin,
       EXISTS (SELECT 1 FROM tpl JOIN passes p ON p.template_id = tpl.id AND p.org_id = ? AND p.mode = ?
                 JOIN scan_staff_badges s ON s.pass_id = p.id AND s.ended_at IS NULL)
         AS badge_template,
       (EXISTS (SELECT 1 FROM pass_rolling r JOIN passes p ON p.id = r.pass_id
                 WHERE r.org_id = ? AND r.mode = ? AND p.template_id IN (SELECT id FROM tpl))
        OR EXISTS (SELECT 1 FROM tpl WHERE json_type(m, '$.scan.rolling') IS NOT NULL)) AS livecode_in_use,
       EXISTS (SELECT 1 ${PAIRED} AND s.device_role = 'customer') AS marquee_paired,
       EXISTS (SELECT 1 ${PAIRED} AND s.device_role = 'kiosk') AS lobby_paired,
       EXISTS (SELECT 1 ${PAIRED} AND d.effective_surface IN ('operator', 'desk')) AS operator_paired,
       EXISTS (SELECT 1 FROM scan_staff WHERE org_id = ? AND role = 'manager' AND disabled_at IS NULL)
         AS managers_set,
       (SELECT count(*) FROM (SELECT 1 FROM scan_staff WHERE org_id = ? AND role = 'manager'
         AND disabled_at IS NULL LIMIT ${COUNT_CAP})) AS n_managers_set,
       EXISTS (SELECT 1 FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id AND b.ended_at IS NULL
                WHERE t.org_id = ? AND t.mode = ? AND t.status = 'active') AS tags_linked,
       (SELECT count(*) FROM (SELECT 1 FROM nfc_tags t JOIN tag_bindings b ON b.tag_id = t.id
         AND b.ended_at IS NULL WHERE t.org_id = ? AND t.mode = ? AND t.status = 'active'
         LIMIT ${COUNT_CAP})) AS n_tags_linked,
       EXISTS (${GUEST_ROWS}) AS guest_codes,
       (SELECT count(*) FROM (${GUEST_ROWS} LIMIT ${COUNT_CAP})) AS n_guest_codes,
       EXISTS (${PRINT_ROWS}) AS prints_issued,
       (SELECT count(*) FROM (${PRINT_ROWS} LIMIT ${COUNT_CAP})) AS n_prints_issued`,
    [
      ...tplArgs,
      orgId,
      sessionId,
      orgId,
      orgId,
      mode,
      orgId,
      mode,
      orgId,
      mode,
      orgId,
      mode,
      sessionId,
      orgId,
      mode,
      sessionId,
      orgId,
      mode,
      sessionId,
      orgId,
      mode,
      orgId,
      orgId,
      orgId,
      mode,
      orgId,
      mode,
      orgId,
      mode,
      now,
      orgId,
      mode,
      orgId,
      mode,
      now,
      orgId,
      mode,
      orgId,
      mode,
      orgId,
      mode,
    ],
  );
  if (!row) return { signals: new Set(), counts: {} };
  const signals = new Set(
    (Object.keys(row) as (keyof Row)[]).filter(
      (k): k is DataSignal => !k.startsWith('n_') && row[k] === 1,
    ),
  );
  const counts: DataFacts['counts'] = {};
  for (const k of ['managers_set', 'tags_linked', 'guest_codes', 'prints_issued'] as const) {
    if (signals.has(k)) counts[k] = row[`n_${k}`];
  }
  return { signals, counts };
}
