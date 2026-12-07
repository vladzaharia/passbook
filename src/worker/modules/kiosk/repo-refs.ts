import type { Mode } from '../../../shared/contracts/common.ts';
import { all } from '../../platform/db.ts';

/** The ids of this org's active templates (not archived or deleted) among `ids`. */
export const orgTemplateIds = async (db: D1Database, orgId: string, ids: readonly string[]) =>
  new Set(
    (
      await all<{ id: string }>(
        db,
        `SELECT id FROM templates WHERE org_id = ? AND status = 'active'
         AND id IN (SELECT value FROM json_each(?))`,
        [orgId, JSON.stringify(ids)],
      )
    ).map((r) => r.id),
  );

/** The ids of this org's unarchived agreements in this mode among `ids` that have a published version: one a guest can accept. */
export const orgAgreementIds = async (
  db: D1Database,
  orgId: string,
  mode: Mode,
  ids: readonly string[],
) =>
  new Set(
    (
      await all<{ id: string }>(
        db,
        `SELECT id FROM scan_agreements WHERE org_id = ? AND mode = ? AND archived_at IS NULL
         AND EXISTS (SELECT 1 FROM scan_agreement_versions v WHERE v.agreement_id = scan_agreements.id AND v.published_at IS NOT NULL)
         AND id IN (SELECT value FROM json_each(?))`,
        [orgId, mode, JSON.stringify(ids)],
      )
    ).map((r) => r.id),
  );
