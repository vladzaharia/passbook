import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { rawCheck } from '../../platform/authority-checks.ts';
import { all } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { SealedPushToken } from './push-token-seal.ts';
import { type AppleCredential, devicePrincipal } from './repo-credential.ts';

export interface NewRegistration {
  deviceId: string;
  pass: AppleCredential;
  /** The token sealed for the shared device row (empty pass id) and for this registration. */
  pushToken: { device: SealedPushToken; registration: SealedPushToken };
  now: number;
}

export interface Displaced {
  deviceId: string;
  badgeId: string;
}

/** Whether the pass holds an active staff badge, and its other devices a new registration displaces. */
export async function badgeDevicesToDisplace(
  db: D1Database,
  passId: string,
  deviceId: string,
): Promise<{ held: boolean; displaced: Displaced[] }> {
  const rows = await all<{ device_id: string | null; badge_id: string }>(
    db,
    `SELECT r.device_id, b.id AS badge_id FROM scan_staff_badges b
     LEFT JOIN registrations r ON r.pass_id = b.pass_id AND r.device_id != ?
     WHERE b.pass_id = ? AND b.ended_at IS NULL`,
    [deviceId, passId],
  );
  return {
    held: rows.length > 0,
    displaced: rows.flatMap((row) =>
      row.device_id ? [{ deviceId: row.device_id, badgeId: row.badge_id }] : [],
    ),
  };
}

const STALE = 'CREDENTIAL_STALE';

/**
 * The registration statements, then the device's grant recording the displaced devices, in one transaction.
 * The grant proves the credential, an active pass and an active org, and that the new registration exists,
 * and that no other device remains, so a refused one (a displaced device returning, a suspended org, a
 * device that registered since the read) registers nothing and records nothing.
 */
export async function registerDisplacing(
  ctx: ServiceContext,
  r: NewRegistration,
  statements: readonly D1PreparedStatement[],
  displaced: readonly Displaced[],
): Promise<{ created: boolean; superseded: string[]; raced?: boolean }> {
  const { pass } = r;
  const g = grant(ctx, {
    purpose: 'org_mode.pass.badge_takeover',
    principal: devicePrincipal(pass),
    target: pass.id,
    checks: [
      rawCheck(
        'lineage',
        `EXISTS (SELECT 1 FROM registrations n WHERE n.pass_id = ? AND n.device_id = ?
           AND n.identity_id = ? AND n.credential_generation = ?)`,
        [pass.id, r.deviceId, pass.identityId, pass.credentialGeneration],
      ),
      // A device registered since the read was not recorded, so it must not be dropped: refuse instead.
      // A badge that ended since the read leaves an ordinary pass, which keeps every device.
      rawCheck(
        'lineage',
        `NOT EXISTS (SELECT 1 FROM registrations x WHERE x.pass_id = ? AND x.device_id != ?)
         OR NOT EXISTS (SELECT 1 FROM scan_staff_badges b WHERE b.pass_id = ? AND b.ended_at IS NULL)`,
        [pass.id, r.deviceId, pass.id],
      ),
    ],
    codes: { actor: STALE, org: STALE, lineage: STALE },
    tables: ['badge_device_supersedes'],
  });
  if (displaced.length > 0)
    g.insertJoined('badge_device_supersedes', {
      parents: { pass_id: pass.id },
      columns: ['device_id', 'badge_id', 'superseded_at'],
      rows: displaced.map((d) => [d.deviceId, d.badgeId, r.now]),
      raise: { key: ['device_id', 'badge_id'], update: ['superseded_at'], raise: 'superseded_at' },
    });
  try {
    await grantedBatchWith(ctx.env.DB, [g], [], statements);
  } catch (error) {
    if (error instanceof AppError && error.code === STALE) {
      ctx.log.info('apple.badge_register_refused', { orgId: pass.orgId, code: STALE });
      // Another device registered since the read: a lost race, not a bad token.
      const now = await badgeDevicesToDisplace(ctx.env.DB, pass.id, r.deviceId);
      const known = new Set(displaced.map((d) => d.deviceId));
      const raced = now.held && now.displaced.some((d) => !known.has(d.deviceId));
      return { created: false, superseded: [], raced };
    }
    throw error;
  }
  return { created: true, superseded: [...new Set(displaced.map((d) => d.deviceId))] };
}
