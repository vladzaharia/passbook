import type { PassJson, Personalization } from '../../../passkit/types.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { jobGrant } from '../../platform/authority.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { all } from '../../platform/db.ts';
import { parseJsonValue } from '../../platform/json-column.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { insertQuadRow, type QuadPlan } from '../quad-codes/repo.ts';
import { planPassQuad, withQuadRetry } from '../quad-codes/service.ts';
import { CREATE_CODES, createRefusal } from './create-grant.ts';
import { ensureCredentialRefKeyset } from './credential-keyset.ts';
import { credentialReferences } from './credential-references.ts';
import { barcodeHashOf, lookupHashOf, lookupValueOf, primaryBarcodeMessage } from './scan-code.ts';

interface BackfillRow {
  id: string;
  org_id: string;
  mode: Mode;
  identity_id: string;
  template_id: string;
  template_version: string;
  row_version: number;
  version: number;
  credential_generation: number;
  lifecycle_generation: number;
  scan_code: string | null;
  barcode_hash: string | null;
  lookup_hash: string | null;
  removed_at: number | null;
  personalization: string;
  lookup_input: string | null;
  pass_json: string | null;
}

/**
 * Fills `scan_code`, `barcode_hash` and `lookup_hash` on passes that predate them. A key is only
 * a candidate when it can be computed (the barcode exists, the lookup input has a value), so
 * a finished backlog selects nothing. Removed passes keep a NULL `barcode_hash`.
 */
export async function backfillScanKeys(
  ctx: ServiceContext,
  limit: number,
  mintScanCode: () => string,
): Promise<number> {
  const db = ctx.env.DB;
  const credentialEnv = { ...ctx.env };
  await ensureCredentialRefKeyset(db, credentialEnv);
  const rows = await all<BackfillRow>(
    db,
    `SELECT p.id, p.org_id, p.mode, p.identity_id, p.template_id, p.template_version, p.row_version, p.version,
       p.credential_generation, p.lifecycle_generation, p.scan_code, p.barcode_hash, p.lookup_hash, p.removed_at, p.personalization,
       CASE WHEN json_valid(tv.manifest) THEN json_extract(tv.manifest, '$.scan.lookup.input') END AS lookup_input,
       (SELECT pv.pass_json FROM pass_versions pv WHERE pv.pass_id = p.id AND pv.version <= p.version
        ORDER BY pv.version DESC LIMIT 1) AS pass_json
     FROM passes p
     LEFT JOIN template_versions tv ON tv.template_id = p.template_id AND tv.version = p.template_version
     WHERE p.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = p.id AND t.state = 'pending')
       AND (
       p.scan_code IS NULL
       OR (p.barcode_hash IS NULL AND p.removed_at IS NULL AND CASE WHEN json_valid(pass_json) THEN (
            json_extract(pass_json, '$.barcodes[0].message') IS NOT NULL
            OR json_extract(pass_json, '$.barcode.message') IS NOT NULL) ELSE 0 END)
       OR (p.lookup_hash IS NULL AND CASE WHEN json_valid(tv.manifest) AND json_valid(p.personalization)
           AND json_extract(tv.manifest, '$.scan.lookup.input') IS NOT NULL THEN
           json_extract(p.personalization, '$."' || json_extract(tv.manifest, '$.scan.lookup.input') || '"') IS NOT NULL
           AND json_extract(p.personalization, '$."' || json_extract(tv.manifest, '$.scan.lookup.input') || '"') <> ''
           ELSE 0 END)
     )
     LIMIT ?`,
    [limit],
  );
  let written = 0;
  for (const row of rows) {
    const scanCode = row.scan_code === null ? mintScanCode() : null;
    const needsBarcode = row.barcode_hash === null && row.removed_at === null;
    const passJson =
      needsBarcode && row.pass_json
        ? (parseJsonValue(row.pass_json, 'pass_versions.pass_json', ctx.log) as
            | PassJson
            | undefined)
        : null;
    const barcodeHash = passJson ? await barcodeHashOf(passJson) : null;
    const personalization =
      row.lookup_hash === null && row.lookup_input
        ? (parseJsonValue(row.personalization, 'passes.personalization', ctx.log) as
            | Personalization
            | undefined)
        : null;
    const value = personalization ? lookupValueOf(personalization, row.lookup_input ?? '') : null;
    const lookupHash = value === null ? null : await lookupHashOf(value);
    const refs = await credentialReferences(credentialEnv, row.org_id, row.mode, {
      scanCode,
      barcodeHash,
      barcodeMessage: barcodeHash && passJson ? primaryBarcodeMessage(passJson) : null,
      lookupHash,
      lookupValue: value,
    });
    const credentialRefs = [...new Set(refs.map((ref) => ref.ref))];
    const build = (plan: QuadPlan | null) => {
      const g = jobGrant(ctx, {
        purpose: 'org_mode.job.pass.backfill_scan_keys',
        job: 'pass-scan-keys',
        orgId: row.org_id,
        mode: row.mode,
        target: row.id,
        tables: ['passes', 'pass_quad_codes'],
        codes: CREATE_CODES,
        checks: [
          rawCheck(
            'stale',
            `(SELECT json_extract(tv.manifest, '$.scan.lookup.input') FROM template_versions tv
              WHERE tv.template_id = ? AND tv.version = ?) IS ?
             AND (SELECT pv.pass_json FROM pass_versions pv WHERE pv.pass_id = ? AND pv.version <= ?
               ORDER BY pv.version DESC LIMIT 1) IS ?`,
            [
              row.template_id,
              row.template_version,
              row.lookup_input,
              row.id,
              row.version,
              row.pass_json,
            ],
          ),
          rawCheck(
            'lineage',
            "NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = ? AND t.state = 'pending')",
            [row.id],
          ),
          tenantCheck(
            'lineage',
            `NOT EXISTS (SELECT 1 FROM pass_credential_tombstones dead WHERE dead.org_id = {org}
              AND dead.mode = {mode} AND dead.credential_hash IN (SELECT value FROM json_each(?)))`,
            [JSON.stringify(credentialRefs)],
          ),
        ],
      });
      g.update('passes', {
        set: {
          scan_code: row.scan_code ?? scanCode,
          barcode_hash: row.barcode_hash ?? barcodeHash,
          lookup_hash: row.lookup_hash ?? lookupHash,
        },
        where: {
          id: row.id,
          row_version: row.row_version,
          credential_generation: row.credential_generation,
          lifecycle_generation: row.lifecycle_generation,
          removed_at: row.removed_at,
          scan_code: row.scan_code,
          barcode_hash: row.barcode_hash,
          lookup_hash: row.lookup_hash,
          deleted_at: null,
        },
        returning: ['id'],
      });
      if (plan) insertQuadRow(g, plan, ctx.clock.now(), scanCode ?? undefined);
      return g;
    };
    try {
      const pass = { id: row.id, orgId: row.org_id, mode: row.mode };
      const [result] = await (scanCode === null
        ? build(null).commit()
        : withQuadRetry(
            () => planPassQuad(ctx, pass, scanCode),
            (plan) => build(plan).commit(),
          ));
      written += result?.results.length ?? 0;
    } catch (error) {
      // A row that moved since the read, or an org that closed, is skipped; the next run retries it.
      if (createRefusal(error) === null) throw error;
    }
  }
  return written;
}
