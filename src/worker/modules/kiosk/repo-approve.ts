import type { Mode } from '../../../shared/contracts/common.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { type GrantCond, tenantSql } from '../../platform/authority-cond.ts';
import { first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type ScannerRow, scannerEpochsOf } from '../scan/repo-device.ts';
import { addPinRehash, type PinRehash } from '../scan/repo-device-badge-bind.ts';

/** The kiosk's own scan the badge read approves: found by the key the kiosk named it with. */
export async function scanIdOfKey(
  db: D1Database,
  orgId: string,
  mode: Mode,
  scannerId: string,
  key: string,
): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    `SELECT id FROM scans WHERE org_id = ? AND mode = ? AND actor_key = ? AND idempotency_key = ?`,
    [orgId, mode, `s:${scannerId}`, key],
  );
  return row?.id ?? null;
}

/** The public name of the pass type (the manifest's name, as holders see it): the only pass fact besides the guest's name an approval shows. */
export async function passTypeName(
  db: D1Database,
  orgId: string,
  passId: string,
): Promise<string | null> {
  const row = await first<{ name: string | null }>(
    db,
    `SELECT json_extract(v.manifest, '$.name') AS name FROM passes p
       JOIN templates t ON t.id = p.template_id
       JOIN template_versions v ON v.template_id = t.id AND v.version = p.template_version
     WHERE p.id = ? AND p.org_id = ?`,
    [passId, orgId],
  );
  return row?.name ?? null;
}

/** When the pass last checked in before `before`; no reader of a guest path calls it. */
export async function earlierCheckInAt(
  db: D1Database,
  orgId: string,
  mode: Mode,
  passId: string,
  before: number,
): Promise<number | null> {
  const row = await first<{ at: number }>(
    db,
    `SELECT at FROM scans WHERE org_id = ? AND mode = ? AND pass_id = ? AND outcome = 'ok'
       AND state = 'done' AND undone_at IS NULL AND at < ? ORDER BY at DESC LIMIT 1`,
    [orgId, mode, passId, before],
  );
  return row?.at ?? null;
}

/** A PIN that verified under an older MAC root, rewritten under the current one. It lands only while the stored hash is the verified one. */
export async function writePinRehash(
  ctx: ServiceContext,
  scanner: ScannerRow,
  staffId: string,
  rehash: PinRehash,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'org_mode.scan.kiosk.approval_pin_rehash',
    principal: {
      kind: 'scanner',
      scannerId: scanner.id,
      credentialEpoch: scannerEpochsOf(scanner).credential,
    },
    checks: [],
    target: scanner.id,
    codes: {},
  });
  addPinRehash(g, staffId, rehash, ctx.clock.now());
  // The challenge is already consumed: a lost write leaves the old hash, which still verifies.
  await grantedBatchWith(ctx.env.DB, [g], []).catch((error: unknown) => {
    ctx.log.warn('kiosk.pin_rehash_skipped', {
      orgId: scanner.orgId,
      scannerId: scanner.id,
      code: 'KIOSK_PIN_REHASH_SKIPPED',
      error,
    });
  });
}

/** Holds an admit to the refusal still being the kiosk's newest done scan, newest by (at, id). */
export const noNewerKioskScan = (
  scannerId: string,
  refusal: { at: number; id: string },
): GrantCond =>
  tenantSql(
    `NOT EXISTS (SELECT 1 FROM scans x WHERE x.org_id = {org} AND x.mode = {mode}
       AND x.actor_key = ? AND x.state = 'done'
       AND (x.at > ? OR (x.at = ? AND x.id > ?)))`,
    [`s:${scannerId}`, refusal.at, refusal.at, refusal.id],
  );
