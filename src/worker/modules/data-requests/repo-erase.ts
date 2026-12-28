import { all, batch, first, stmt } from '../../platform/db.ts';
import { voidedKey } from '../passes/file.ts';
import { assetsFromResult, listAssetsStmt } from '../passes/repo-history-assets.ts';
import { mapPass, type Pass } from '../passes/repo-map.ts';
import { memberPhotoFromResult, memberPhotoStmt } from '../passes/repo-member-photo.ts';
import type { RequestRow } from './repo.ts';

export type ErasePhase = 'pending' | 'voided' | 'retired' | 'deleted' | 'scrubbed';

export interface ErasePassRow {
  pass_ref: string;
  pass_id: string | null;
  scrub_id: string | null;
  phase: ErasePhase;
  fence: string | null;
  staged_keys: string | null;
}

/** An erasure the job may work on: the request by id, whatever its org. */
export const eraseRequest = (db: D1Database, id: string) =>
  first<RequestRow>(db, "SELECT * FROM data_requests WHERE id = ? AND kind = 'erasure'", [id]);

/** The snapshot rows still to do, in ref order after `after`. */
export const unfinishedPasses = (db: D1Database, requestId: string, after: string, limit: number) =>
  all<ErasePassRow>(
    db,
    `SELECT pass_ref, pass_id, scrub_id, phase, fence, staged_keys FROM data_request_passes
     WHERE request_id = ? AND released_at IS NULL AND phase IN ('pending', 'voided', 'retired') AND pass_ref > ?
     ORDER BY pass_ref LIMIT ?`,
    [requestId, after, limit],
  );

export async function phaseCounts(
  db: D1Database,
  requestId: string,
): Promise<{ total: number; unfinished: number; deleted: number }> {
  const row = await first<{ total: number; unfinished: number; deleted: number }>(
    db,
    `SELECT count(*) AS total,
       coalesce(sum(released_at IS NULL AND phase IN ('pending', 'voided', 'retired')), 0) AS unfinished,
       coalesce(sum(phase IN ('deleted', 'scrubbed')), 0) AS deleted
     FROM data_request_passes WHERE request_id = ?`,
    [requestId],
  );
  return row ?? { total: 0, unfinished: 0, deleted: 0 };
}

export const refsOf = async (db: D1Database, requestId: string): Promise<string[]> =>
  (
    await all<{ pass_ref: string }>(
      db,
      'SELECT pass_ref FROM data_request_passes WHERE request_id = ? AND released_at IS NULL ORDER BY pass_ref',
      [requestId],
    )
  ).map((r) => r.pass_ref);

export async function loadPass(db: D1Database, orgId: string, id: string): Promise<Pass | null> {
  const row = await first<Parameters<typeof mapPass>[0]>(
    db,
    'SELECT * FROM passes WHERE org_id = ? AND id = ?',
    [orgId, id],
  );
  return row ? mapPass(row) : null;
}

/** Signature images of the pass's agreement acceptances: the rows cascade, the files do not. */
export async function signatureKeys(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string[]> {
  const rows = await all<{ signature_key: string }>(
    db,
    'SELECT signature_key FROM scan_agreement_acceptances WHERE org_id = ? AND pass_id = ? AND signature_key IS NOT NULL',
    [orgId, passId],
  );
  return rows.map((r) => r.signature_key);
}

/** An erasure can also retire an invitation on a different pass held by that organization. */
export async function erasureHeld(db: D1Database, orgId: string, passId: string) {
  return (
    (await first(
      db,
      'SELECT 1 FROM pass_erasure_holds WHERE org_id=? AND (pass_id IS NULL OR pass_id=?) LIMIT 1',
      [orgId, passId],
    )) !== null
  );
}

/** Requests the sweep picks up: `erasing` ones, and `on_hold` ones whose unfinished passes are all free. */
export const sweepable = (db: D1Database, limit: number, now: number) =>
  all<{ id: string }>(
    db,
    `SELECT r.id FROM data_requests r
     WHERE r.kind = 'erasure' AND (r.erase_lease_until IS NULL OR r.erase_lease_until < ?) AND (r.state = 'erasing' OR (r.state = 'on_hold' AND NOT EXISTS (
       SELECT 1 FROM pass_erasure_holds h WHERE h.org_id = r.org_id
         AND (h.pass_id IS NULL OR h.pass_id IN (
           SELECT p.pass_id FROM data_request_passes p
           WHERE p.request_id = r.id AND p.released_at IS NULL AND p.phase IN ('pending', 'voided', 'retired') AND p.pass_id IS NOT NULL)))))
     ORDER BY coalesce(r.erase_last_at, 0), r.created_at LIMIT ?`,
    [now, limit],
  );

/** The receipt lands only while no snapshot row is short of the final phase. */
export const receiptGate = (requestId: string, finalPhase: ErasePhase) => ({
  sql: '(SELECT count(*) FROM data_request_passes WHERE request_id = ? AND released_at IS NULL AND phase <> ?) = ?',
  params: [requestId, finalPhase, 0],
});

/** The objects the pass's rows name (file, versions, voided copies, assets, member photo), read before any row goes. */
export async function passObjectKeys(db: D1Database, pass: Pass): Promise<string[]> {
  const [versionRows, assetRows, photoRow] = await batch(db, [
    stmt(db, 'SELECT object_key, version FROM pass_versions WHERE pass_id = ?', [pass.id]),
    listAssetsStmt(db, pass.id),
    memberPhotoStmt(db, pass.orgId, pass.id),
  ]);
  const keys = new Set<string>([pass.objectKey, voidedKey(pass.id, pass.version)]);
  const photo = memberPhotoFromResult(photoRow);
  if (photo) keys.add(photo.r2_key);
  for (const v of (versionRows?.results ?? []) as {
    object_key: string | null;
    version: number;
  }[]) {
    if (v.object_key) keys.add(v.object_key);
    keys.add(voidedKey(pass.id, v.version));
  }
  for (const a of assetsFromResult(assetRows)) keys.add(a.r2Key);
  return [...keys];
}
