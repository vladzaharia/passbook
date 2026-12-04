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

/** The other devices of a pass that holds an active staff badge: a new registration displaces them. */
export async function badgeDevicesToDisplace(
  db: D1Database,
  passId: string,
  deviceId: string,
): Promise<Displaced[]> {
  const rows = await all<{ device_id: string; badge_id: string }>(
    db,
    `SELECT r.device_id, b.id AS badge_id FROM registrations r
     JOIN scan_staff_badges b ON b.pass_id = r.pass_id AND b.ended_at IS NULL
     WHERE r.pass_id = ? AND r.device_id != ?`,
    [passId, deviceId],
  );
  return rows.map((row) => ({ deviceId: row.device_id, badgeId: row.badge_id }));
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
): Promise<{ created: boolean; superseded: string[] }> {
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
      rawCheck(
        'lineage',
        'NOT EXISTS (SELECT 1 FROM registrations x WHERE x.pass_id = ? AND x.device_id != ?)',
        [pass.id, r.deviceId],
      ),
    ],
    codes: { actor: STALE, org: STALE, lineage: STALE },
    tables: ['badge_device_supersedes'],
  });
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
      return { created: false, superseded: [] };
    }
    throw error;
  }
  return { created: true, superseded: [...new Set(displaced.map((d) => d.deviceId))] };
}
